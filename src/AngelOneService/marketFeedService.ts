import { EventEmitter } from "events";
import { AngelOneConfig, SubscriptionParams, ExchangeType, FeedEvent, FeedEventType, StandardizedResponse, EventData, FeedEvents, Tick } from "./config/types";
import { AngelOneSession, SessionData } from "./providers/angelOne/session";
import { AngelOneProvider } from "./providers/angelOne";
import { BaseMarketProvider } from "./providers/baseProvider";
import { fetchScripMaster, filterByExchangeTypes, groupTokensByExchange, ScripMasterEntry } from "./providers/angelOne/scripMaster";
import { serviceDefaults } from "./config/defaults";
import { createErrorResponse, createWarnResponse, createInfoResponse, createStatusResponse } from "./utils/responseHelper";

interface AccountSession {
  account: AngelOneConfig['accounts'][0];
  session: SessionData;
}

export class AngelOneFeedService extends EventEmitter {
  override on<K extends keyof FeedEvents>(event: K, listener: (...args: FeedEvents[K]) => void): this {
    return super.on(event, listener as any);
  }

  override emit<K extends keyof FeedEvents>(event: K, ...args: FeedEvents[K]): boolean {
    return super.emit(event, ...args);
  }
  private workers: BaseMarketProvider[] = [];
  private isRestarting = false;
  private isShuttingDown = false;
  private readonly maxTokensPerConnection: number;
  private readonly maxLoginRetries: number;
  private readonly skipExcessTokens: boolean;
  private readonly connectionDelayMs: number;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly rateLimitBackoffMs: number;
  private readonly maxReconnectAttempts: number;
  private readonly gracefulShutdownTimeoutMs: number;
  private readonly baseUrl: string;
  private readonly wsUrl: string;
  private readonly scripMasterUrl: string;

  constructor(private readonly config: AngelOneConfig) {
    super();
    this.maxTokensPerConnection = Math.min(config.maxTokensPerConnection ?? serviceDefaults.defaults.maxTokensPerConnection, 1000);
    this.maxLoginRetries = config.maxLoginRetries ?? serviceDefaults.defaults.maxLoginRetries;
    this.skipExcessTokens = config.skipExcessTokens ?? serviceDefaults.defaults.skipExcessTokens;
    this.connectionDelayMs = config.connectionDelayMs ?? serviceDefaults.defaults.connectionDelayMs;
    this.baseReconnectDelayMs = config.baseReconnectDelayMs ?? serviceDefaults.defaults.baseReconnectDelayMs;
    this.maxReconnectDelayMs = config.maxReconnectDelayMs ?? serviceDefaults.defaults.maxReconnectDelayMs;
    this.rateLimitBackoffMs = config.rateLimitBackoffMs ?? serviceDefaults.defaults.rateLimitBackoffMs;
    this.maxReconnectAttempts = config.maxReconnectAttempts ?? serviceDefaults.defaults.maxReconnectAttempts;
    this.gracefulShutdownTimeoutMs = config.gracefulShutdownTimeoutMs ?? 5000;

    this.baseUrl = config.baseUrl ?? serviceDefaults.angelOne.baseUrl;
    this.wsUrl = config.wsUrl ?? serviceDefaults.angelOne.wsUrl;
    this.scripMasterUrl = config.scripMasterUrl ?? serviceDefaults.angelOne.scripMasterUrl;
  }

  async start() {
    if (this.isShuttingDown) {
      this.emitEvent(FeedEventType.ERROR, createErrorResponse('SERVICE_SHUTTING_DOWN', 'Cannot start - service is shutting down'));
      return;
    }
    this.emitEvent(FeedEventType.INFO, createInfoResponse("Initializing Angel One Feed Service..."));

    let orchestrationAttempts = 0;
    const maxOrchestrationRetries = 2;
    const retryDelay = 1000;

    while (orchestrationAttempts < maxOrchestrationRetries && !this.isShuttingDown) {
      orchestrationAttempts++;
      try {
        await this.initializeProviders();
        break;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.emitEvent(FeedEventType.ERROR, createErrorResponse('ORCHESTRATION_FAILED', `Service orchestration failed (Attempt ${orchestrationAttempts}/${maxOrchestrationRetries}): ${msg}`));

        if (orchestrationAttempts < maxOrchestrationRetries && !this.isShuttingDown) {
          this.emitEvent(FeedEventType.INFO, createInfoResponse(`Retrying orchestration in ${retryDelay / 1000}s...`));
          await this.delay(retryDelay);
        } else {
          this.emitEvent(FeedEventType.ERROR, createErrorResponse('SERVICE_FATAL_ERROR', `Max orchestration retries reached. Service stopped.`));
        }
      }
    }
  }

  private async initializeProviders() {
    let scripMasterEntries: ScripMasterEntry[];
    try {
      scripMasterEntries = await fetchScripMaster(this.scripMasterUrl);
      this.emitEvent(FeedEventType.INFO, createInfoResponse(`Scrip master data synchronization complete: ${scripMasterEntries.length.toLocaleString()} tokens downloaded`));
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.emitEvent(FeedEventType.ERROR, createErrorResponse('SCRIP_MASTER_FETCH_FAILED', `Scrip master synchronization failure: ${msg}`, { error: msg, url: this.scripMasterUrl }));
      throw error;
    }

    if (this.config.exchangeTypes && this.config.exchangeTypes.length > 0) {
      scripMasterEntries = filterByExchangeTypes(scripMasterEntries, this.config.exchangeTypes);
      this.emitEvent(FeedEventType.INFO, createInfoResponse(`Configuration mapping applied: ${scripMasterEntries.length.toLocaleString()} tokens matched exchange settings`));
    }

    if (scripMasterEntries.length === 0) {
      const msg = `No tokens found for the configured Exchange Types: [${this.config.exchangeTypes?.join(', ') || 'ALL'}]. Please check your exchangeTypes configuration.`;
      this.emitEvent(FeedEventType.WARN, createWarnResponse('NO_TOKENS_MATCHED', msg));
      return;
    }

    const tokensByExchange = groupTokensByExchange(scripMasterEntries);
    const totalTokens = scripMasterEntries.length;
    const tokensPerAccount = this.maxTokensPerConnection;
    const requiredAccounts = Math.ceil(totalTokens / tokensPerAccount);
    const configuredAccounts = this.config.accounts.length;

    const accountsToUse = Math.min(configuredAccounts, requiredAccounts);

    if (configuredAccounts < requiredAccounts) {
      if (!this.skipExcessTokens) {
        this.emitEvent(FeedEventType.ERROR, createErrorResponse('INSUFFICIENT_ACCOUNTS', `Scaling limit reached: Insufficient accounts for requested token load. Required: ${requiredAccounts}, Available: ${configuredAccounts}`, { required: requiredAccounts, have: configuredAccounts }));
        return;
      }
      this.emitEvent(FeedEventType.WARN, createWarnResponse('INSUFFICIENT_ACCOUNTS', `Partial scaling active: Insufficient accounts for full token load. Required: ${requiredAccounts}, Available: ${configuredAccounts}`, { required: requiredAccounts, have: configuredAccounts }));
    }

    const sessionManager = new AngelOneSession(this.baseUrl, this.maxLoginRetries);
    const loggedInAccounts: AccountSession[] = [];

    for (let i = 0; i < accountsToUse; i++) {
      const account = this.config.accounts[i];

      if (i > 0) {
        const loginDelay = 2000; // 2s delay between account logins
        await this.delay(loginDelay);
      }

      try {
        const session = await sessionManager.login(account);
        loggedInAccounts.push({ account, session });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.emitEvent(FeedEventType.ERROR, createErrorResponse('LOGIN_FAILED', `Account ${account.clientCode} failed to log in: ${msg}`, {
          clientCode: account.clientCode,
          reason: msg,
          maxRetries: this.maxLoginRetries
        }));
      }
    }

    if (loggedInAccounts.length === 0) {
      throw new Error('No accounts logged in successfully. Check your credentials and connectivity.');
    }

    this.emitEvent(FeedEventType.INFO, createInfoResponse(`Authentication successful: ${loggedInAccounts.length} session(s) active`), { accounts: loggedInAccounts.map(a => a.account.clientCode) });

    const postLoginDelayMs = this.config.postLoginDelayMs ?? 5000;
    await this.delay(postLoginDelayMs);

    const allTokens = Array.from(tokensByExchange.entries()).flatMap(([exchangeType, tokens]) =>
      tokens.map(token => ({ exchangeType, token }))
    );

    let tokenIndex = 0;
    const maxCapacity = loggedInAccounts.length * tokensPerAccount;
    const tokensToAssign = Math.min(allTokens.length, maxCapacity);

    for (const { account, session } of loggedInAccounts) {
      const accountTokensEnd = Math.min(tokenIndex + tokensPerAccount, tokensToAssign);
      const accountTokens = allTokens.slice(tokenIndex, accountTokensEnd);
      tokenIndex = accountTokensEnd;

      if (accountTokens.length === 0) break;

      const tokensByExchangeForAccount = new Map<ExchangeType, string[]>();
      for (const { exchangeType, token } of accountTokens) {
        const tokens = tokensByExchangeForAccount.get(exchangeType) || [];
        tokens.push(token);
        tokensByExchangeForAccount.set(exchangeType, tokens);
      }

      const chunks = this.chunkTokensByExchange(tokensByExchangeForAccount, this.maxTokensPerConnection);

      for (const chunk of chunks) {
        const provider = new AngelOneProvider(
          account.clientCode,
          session.feedToken,
          account.apiKey,
          session.jwtToken,
          this.config.subscriptionMode,
          chunk,
          this.wsUrl,
          () => this.restart(),
          (type, message, data) => this.emitEvent(type, message, data, account.clientCode),
          {
            maxReconnectAttempts: this.maxReconnectAttempts,
            baseReconnectDelayMs: this.baseReconnectDelayMs,
            maxReconnectDelayMs: this.maxReconnectDelayMs,
            rateLimitBackoffMs: this.rateLimitBackoffMs,
          }
        );

        // Track worker immediately so it can be managed even if initial connection fails
        this.workers.push(provider);

        // Start connection without awaiting it here to allow parallel initialization
        (async () => {
          const workerIndex = this.workers.length - 1;
          if (workerIndex > 0) {
            await this.delay(workerIndex * this.connectionDelayMs);
          }
          try {
            await provider.connect();
            this.emitEvent(FeedEventType.STATUS, createStatusResponse('FEED_CONNECTED', 'Real-time market feed connection established successfully'), { tokenCount: chunk.reduce((s, p) => s + p.tokens.length, 0), exchangeCount: chunk.length }, account.clientCode);
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this.emitEvent(FeedEventType.INFO, createInfoResponse(`Connection failed: ${msg}`));
            // Reconnection logic inside AngelOneProvider will handle the retry
          }
        })();
      }
    }

    this.emitEvent(FeedEventType.INFO, createInfoResponse(`Market feed orchestration complete: ${this.workers.length} active worker(s) synchronized`), { workerCount: this.workers.length });

    if (tokenIndex < allTokens.length) {
      const total = allTokens.length;
      const subscribed = tokenIndex;
      const pending = total - subscribed;

      this.emitEvent(
        FeedEventType.WARN,
        createWarnResponse('PENDING_SUBSCRIPTIONS', `Capacity threshold reached: ${pending.toLocaleString()} tokens remain unsubscribed due to account limits`, { total, subscribed, pending })
      );
    }
  }

  private emitEvent(type: FeedEventType, message: StandardizedResponse | string, data: EventData = null, clientCode?: string) {
    if (typeof message === 'object') {
      if (clientCode) message.clientCode = clientCode;
      if (data) message.data = data;
      if (!message.timestamp) message.timestamp = Date.now();
    }

    const event: FeedEvent = {
      type,
      message,
      clientCode,
    };
    this.emit('event', event);

    if (type === FeedEventType.TICK && data) {
      this.emit('tick', data as Tick, clientCode);
    }

    if (type === FeedEventType.ERROR) this.emit('error', event);
    if (type === FeedEventType.WARN) this.emit('warn', event);
    if (type === FeedEventType.INFO) this.emit('info', event);
    if (type === FeedEventType.STATUS) this.emit('status', event);
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private chunkTokensByExchange(
    tokensByExchange: Map<ExchangeType, string[]>,
    maxPerChunk: number
  ): SubscriptionParams[][] {
    const chunks: SubscriptionParams[][] = [];
    let currentChunk: SubscriptionParams[] = [];
    let currentChunkSize = 0;

    for (const [exchangeType, tokens] of tokensByExchange) {
      let tokenIndex = 0;

      while (tokenIndex < tokens.length) {
        const remainingSpace = maxPerChunk - currentChunkSize;
        const tokensToAdd = tokens.slice(tokenIndex, tokenIndex + remainingSpace);

        if (tokensToAdd.length > 0) {
          const existingEntry = currentChunk.find(p => p.exchangeType === exchangeType);
          if (existingEntry) {
            existingEntry.tokens.push(...tokensToAdd);
          } else {
            currentChunk.push({ exchangeType, tokens: tokensToAdd });
          }
          currentChunkSize += tokensToAdd.length;
          tokenIndex += tokensToAdd.length;
        }

        if (currentChunkSize >= maxPerChunk) {
          chunks.push(currentChunk);
          currentChunk = [];
          currentChunkSize = 0;
        }
      }
    }

    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    return chunks;
  }

  private async restart() {
    if (this.isRestarting || this.isShuttingDown) return;
    this.isRestarting = true;

    this.emitEvent(FeedEventType.WARN, createWarnResponse('AUTH_ERROR_RESTART', "Authentication failure detected. Initiating global service restart..."));
    await this.stopAll();

    await this.delay(5000);
    await this.initializeProviders();

    this.isRestarting = false;
  }

  async stopAll(): Promise<void> {
    if (this.isShuttingDown && this.workers.length === 0) return;

    this.isShuttingDown = true;
    const workerCount = this.workers.length;

    if (workerCount === 0) {
      this.isShuttingDown = false;
      return;
    }

    this.emitEvent(FeedEventType.INFO, createInfoResponse(`Graceful shutdown initiated: Stopping ${workerCount} worker(s)...`));

    const closePromises = this.workers.map((worker) => {
      return worker.close(this.gracefulShutdownTimeoutMs).catch((err: Error) => {
        this.emitEvent(FeedEventType.WARN, createWarnResponse('WORKER_CLOSE_FAILED', `Error closing worker: ${err.message}`, { issue: err.message }));
      });
    });

    await Promise.all(closePromises);

    this.workers = [];
    this.isShuttingDown = false;
    this.emitEvent(FeedEventType.INFO, createInfoResponse(`Service shutdown finalized: All ${workerCount} worker(s) stopped gracefully`));
  }

  get activeWorkers(): number {
    return this.workers.length;
  }
}

export function createAngelOneFeedService(config: AngelOneConfig): AngelOneFeedService {
  return new AngelOneFeedService(config);
}