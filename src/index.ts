import { createAngelOneFeedService, SubscriptionMode, ExchangeType, loadAccountsFromFile } from "./AngelOneService";
import { logger } from "./config/global";

async function main() {
  try {
    const accountsFilePath = process.env.ACCOUNTS_FILE_PATH || 'accounts.json';
    const accounts = loadAccountsFromFile(accountsFilePath);

    logger.info(`Loaded accounts from: ${accountsFilePath}`);

    const angelOneFeed = createAngelOneFeedService({
      accounts,
      subscriptionMode: SubscriptionMode.QUOTE,
      exchangeTypes: [ExchangeType.NSE_CM],
      maxTokensPerConnection: 1000,
      maxLoginRetries: 5,
      skipExcessTokens: true,
      postLoginDelayMs: 1000,
    });

    angelOneFeed.on('error', (event) => {
      logger.error(event);
    });

    angelOneFeed.on('warn', (event) => {
      logger.warn(event);
    });

    angelOneFeed.on('info', (event) => {
      logger.info(event.message);
    });

    angelOneFeed.on('status', (event) => {
      logger.info(event.message);
    });

    // angelOneFeed.on('tick', (tick, clientCode) => {
    //   logger.tick(tick, clientCode);
    // });

    await angelOneFeed.start();

    const shutdown = async (signal: string) => {
      logger.info(`${signal} received. Shutting down gracefully...`);
      await angelOneFeed.stopAll();
      logger.info('Shutdown complete.');
      process.exit(0);
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

    process.on('uncaughtException', (error) => {
      logger.error(`Uncaught Exception: ${error.message}`);
      logger.debug(error.stack || 'No stack trace');
    });

    process.on('unhandledRejection', (reason) => {
      logger.error(`Unhandled Rejection: ${reason}`);
    });

  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error(`Failed to start application: ${msg}`);
    process.exit(1);
  }
}

main();