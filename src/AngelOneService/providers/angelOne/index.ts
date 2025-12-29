import WebSocket from 'ws';
import { SubscriptionParams, SubscriptionMode, WebSocketErrorResponse, FeedEventType, EventData, StandardizedResponse } from '../../config/types';
import { AngelOneParser } from './parser';
import { BaseMarketProvider } from '../baseProvider';
import { createErrorResponse, createWarnResponse, createInfoResponse, createStatusResponse } from '../../utils/responseHelper';

export class AngelOneProvider extends BaseMarketProvider {
  private ws: WebSocket | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private isRateLimited = false;
  private correlationCounter = 0;
  private isShuttingDown = false;
  private lastMessageTimestamp = 0;

  private readonly maxReconnectAttempts: number;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly rateLimitBackoffMs: number;

  constructor(
    private clientCode: string,
    private feedToken: string,
    private apiKey: string,
    private jwtToken: string,
    private subscriptionMode: SubscriptionMode,
    private tokensToWatch: SubscriptionParams[],
    private wsUrl: string,
    private onAuthError?: () => void,
    private onEvent?: (type: FeedEventType, message: string | StandardizedResponse, data?: EventData, clientCode?: string) => void,
    config?: {
      maxReconnectAttempts?: number;
      baseReconnectDelayMs?: number;
      maxReconnectDelayMs?: number;
      rateLimitBackoffMs?: number;
    }
  ) {
    super();
    this.maxReconnectAttempts = config?.maxReconnectAttempts ?? 10;
    this.baseReconnectDelayMs = config?.baseReconnectDelayMs ?? 5000;
    this.maxReconnectDelayMs = config?.maxReconnectDelayMs ?? 60000;
    this.rateLimitBackoffMs = config?.rateLimitBackoffMs ?? 30000;
  }

  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.isClosingManually = false;
      this.isRateLimited = false;

      this.ws = new WebSocket(this.wsUrl, {
        headers: {
          'Authorization': this.jwtToken,
          'x-api-key': this.apiKey,
          'x-client-code': this.clientCode,
          'x-feed-token': this.feedToken,
        },
      });

      let isResolved = false;
      const cleanupListeners = () => {
        this.ws?.removeAllListeners('open');
        this.ws?.removeAllListeners('error');
        this.ws?.removeAllListeners('close');
      };

      const connectionTimeout = setTimeout(() => {
        if (!isResolved) {
          isResolved = true;
          cleanupListeners();
          this.ws?.close();
          reject(new Error('Connection timeout'));
        }
      }, 30000);

      this.ws.on('open', () => {
        if (isResolved) return;
        isResolved = true;
        clearTimeout(connectionTimeout);

        this.reconnectAttempts = 0;
        this.isRateLimited = false;
        this.startHeartbeat();
        this.subscribe(this.tokensToWatch);

        // Standard delay for subscription processing
        setTimeout(() => {
          resolve();
        }, 1000);
      });

      this.ws.on('message', async (data: WebSocket.Data) => {
        this.lastMessageTimestamp = Date.now();
        if (data instanceof Buffer) {
          const firstByte = data.length > 0 ? data.readUInt8(0) : 0;

          if (firstByte === 123) { // ASCII '{' - Treat as JSON
            this.handleTextMessage(data.toString('utf8'));
            return;
          }

          const tick = AngelOneParser.parse(data);
          if (tick) {
            if (this.onEvent) this.onEvent(FeedEventType.TICK, `Tick received`, tick);
          }
        } else if (typeof data === 'string') {
          this.handleTextMessage(data);
        }
      });

      this.ws.on('error', (error: Error & { message?: string }) => {
        const errorMsg = error.message || String(error);
        const isThrottled = errorMsg.includes('429');

        if (isThrottled) {
          this.isRateLimited = true;
        }

        if (!isResolved) {
          isResolved = true;
          clearTimeout(connectionTimeout);
          // We don't cleanup listeners here because we want 'close' to trigger reconnect()
          reject(error);
        }

        if (isThrottled) {
          if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`API Throttling detected: Rate limit exceeded (HTTP 429)`));
        } else {
          if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`WebSocket communication failure: ${errorMsg}`));
        }
      });

      this.ws.on('close', (code, reason) => {
        const reasonStr = reason instanceof Buffer ? reason.toString() : (typeof reason === 'string' ? reason : 'No reason provided');

        if (!isResolved) {
          isResolved = true;
          clearTimeout(connectionTimeout);
          // We don't cleanup listeners here to allow standard lifecycle handling
          reject(new Error(`WebSocket closed before connection: ${reasonStr} (${code})`));
        }

        this.stopHeartbeat();

        if (!this.isClosingManually && !this.isShuttingDown) {
          if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`WebSocket connection terminated (Status Code: ${code})`));
          this.reconnect();
        }
      });
    });
  }

  private handleTextMessage(data: string) {
    if (data === 'pong') {
      if (this.onEvent) {
        this.onEvent(
          FeedEventType.STATUS,
          createStatusResponse('HEARTBEAT_PONG', `Heartbeat synchronized: Pong received for account ${this.clientCode}`),
          undefined,
          this.clientCode
        );
      }
      return;
    }

    try {
      const parsed = JSON.parse(data) as Partial<WebSocketErrorResponse>;

      if (parsed.errorCode) {
        // Log all server errors as INFO as per user request to reduce noise
        if (this.onEvent) {
          this.onEvent(FeedEventType.INFO, createInfoResponse(`Server Error: [${parsed.errorCode}] ${parsed.errorMessage}`));
        }

        if (parsed.errorCode === 'E1002') {
          if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`Exchange limit reached: Daily subscription quota exceeded (1000 tokens max)`));
        }
        return;
      }

      if (parsed.errorMessage?.toLowerCase().includes('invalid token')) {
        if (this.onAuthError) this.onAuthError();
      }

      if (this.onEvent) {
        // Still keep JSON response logging for non-errors as status
        this.onEvent(FeedEventType.STATUS, createStatusResponse('WS_JSON_RESPONSE', `Server response received: ${data}`), undefined, this.clientCode);
      }
    } catch {
    }
  }

  subscribe(params: SubscriptionParams[]) {
    if (this.ws?.readyState !== WebSocket.OPEN) {
      if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`Subscription failed: WebSocket connection is currently closed`));
      return;
    }

    const correlationID = this.generateCorrelationID();
    const payload = {
      correlationID,
      action: 1,
      params: {
        mode: this.subscriptionMode,
        tokenList: params,
      },
    };

    this.ws.send(JSON.stringify(payload));

    const totalTokens = params.reduce((sum, p) => sum + p.tokens.length, 0);
    if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`Market data subscription request dispatched [Tokens: ${totalTokens.toLocaleString()}, Mode: ${SubscriptionMode[this.subscriptionMode]}]`));
  }

  unsubscribe(params: SubscriptionParams[]) {
    if (this.ws?.readyState !== WebSocket.OPEN) {
      return;
    }

    const correlationID = this.generateCorrelationID();
    const payload = {
      correlationID,
      action: 0,
      params: {
        mode: this.subscriptionMode,
        tokenList: params,
      },
    };

    this.ws.send(JSON.stringify(payload));
  }

  private generateCorrelationID(): string {
    this.correlationCounter++;
    return `${this.clientCode.slice(0, 5)}${this.correlationCounter.toString().padStart(5, '0')}`;
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.lastMessageTimestamp = Date.now();

    this.heartbeatInterval = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        const inactiveTime = Date.now() - this.lastMessageTimestamp;

        if (inactiveTime > 60000) {
          if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`Inactivity detected: Connection silent for ${Math.round(inactiveTime / 1000)}s, initiating reconnection...`));
          this.ws.close(4000, 'Heartbeat timeout');
        } else if (inactiveTime > 30000) {
          if (this.onEvent) {
            this.onEvent(
              FeedEventType.STATUS,
              createStatusResponse('HEARTBEAT_PING', `Heartbeat check: Sending ping`),
              undefined,
              this.clientCode
            );
          }
          this.ws.send('ping');
        }
      }
    }, 10000);
  }

  stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  private reconnect() {
    if (this.isShuttingDown) {
      return;
    }

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      if (this.onEvent) this.onEvent(FeedEventType.ERROR, createErrorResponse('MAX_RECONNECT_REACHED', `Persistent connection failure: Maximum reconnection attempts (${this.maxReconnectAttempts}) exhausted`, { attempts: this.reconnectAttempts }));
      return;
    }

    this.reconnectAttempts++;

    const baseDelay = this.isRateLimited ? this.rateLimitBackoffMs : this.baseReconnectDelayMs;
    const exponentialDelay = baseDelay * Math.pow(2, this.reconnectAttempts - 1);
    const jitter = Math.random() * 2000;
    const delay = Math.min(exponentialDelay + jitter, this.maxReconnectDelayMs);

    if (this.onEvent) {
      this.onEvent(FeedEventType.INFO, createInfoResponse(`Connection lost: Re-establishing link in ${Math.round(delay)}ms (Attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})${this.isRateLimited ? ' [API Backoff active]' : ''}`));
    }

    setTimeout(() => {
      this.connect().catch((err: Error) => {
        if (this.onEvent) this.onEvent(FeedEventType.INFO, createInfoResponse(`Reconnection failed: ${err.message}`));
      });
    }, delay);
  }

  async close(timeoutMs: number = 5000): Promise<void> {
    this.isShuttingDown = true;
    this.isClosingManually = true;
    this.stopHeartbeat();

    if (!this.ws) {
      return;
    }

    if (this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.ws = null;
      return;
    }

    return new Promise<void>((resolve) => {
      const cleanup = () => {
        this.ws = null;
        resolve();
      };

      const timeout = setTimeout(() => {
        if (this.ws) {
          this.ws.terminate();
        }
        cleanup();
      }, timeoutMs);

      this.ws!.once('close', () => {
        clearTimeout(timeout);
        cleanup();
      });

      this.ws!.close(1000, 'Graceful shutdown');
    });
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN && !this.isShuttingDown;
  }
}
