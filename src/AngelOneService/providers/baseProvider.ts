import { Tick, SubscriptionParams } from "../config/types";

export abstract class BaseMarketProvider {
  protected isClosingManually = false;

  abstract connect(): Promise<void>;
  abstract subscribe(params: SubscriptionParams[]): void;
  abstract close(timeoutMs?: number): Promise<void>;

  /**
   * Optional heartbeat check
   */
  abstract startHeartbeat?(): void;
  abstract stopHeartbeat?(): void;
}
