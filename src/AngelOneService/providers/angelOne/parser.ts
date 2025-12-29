import {
  Tick,
  LTPTick,
  QuoteTick,
  SnapQuoteTick,
  BestFiveEntry,
  SubscriptionMode,
  CURRENCY_EXCHANGES,
} from '../../config/types';

export class AngelOneParser {
  private static readonly LTP_PACKET_SIZE = 51;
  private static readonly QUOTE_PACKET_SIZE = 123;
  private static readonly SNAP_QUOTE_PACKET_SIZE = 379;
  private static readonly BEST_FIVE_ENTRY_SIZE = 20;
  private static readonly BEST_FIVE_COUNT = 10;

  static parse(buffer: Buffer): Tick | null {
    try {
      if (buffer.length < this.LTP_PACKET_SIZE) {
        return null;
      }

      const mode = buffer.readUInt8(0) as SubscriptionMode;
      const exchange = buffer.readUInt8(1);
      const token = buffer.subarray(2, 27).toString('utf8').replace(/\0/g, '').trim();
      const sequenceNumber = buffer.readBigInt64LE(27);
      const exchangeTimestamp = Number(buffer.readBigInt64LE(35));

      const isCurrency = CURRENCY_EXCHANGES.includes(exchange);
      const priceDivisor = isCurrency ? 10000000.0 : 100.0;

      const ltpRaw = buffer.readBigInt64LE(43);
      const ltp = Number(ltpRaw) / priceDivisor;

      if (mode === SubscriptionMode.LTP) {
        return {
          type: 'tick',
          mode: SubscriptionMode.LTP,
          exchange,
          token,
          sequenceNumber,
          exchangeTimestamp,
          ltp,
        } as LTPTick;
      }

      if (buffer.length < this.QUOTE_PACKET_SIZE) {
        return null;
      }

      const lastTradedQty = Number(buffer.readBigInt64LE(51));
      const avgTradedPrice = Number(buffer.readBigInt64LE(59)) / priceDivisor;
      const volumeTraded = Number(buffer.readBigInt64LE(67));
      const totalBuyQty = buffer.readDoubleLE(75);
      const totalSellQty = buffer.readDoubleLE(83);
      const openPrice = Number(buffer.readBigInt64LE(91)) / priceDivisor;
      const highPrice = Number(buffer.readBigInt64LE(99)) / priceDivisor;
      const lowPrice = Number(buffer.readBigInt64LE(107)) / priceDivisor;
      const closePrice = Number(buffer.readBigInt64LE(115)) / priceDivisor;

      if (mode === SubscriptionMode.QUOTE) {
        return {
          type: 'tick',
          mode: SubscriptionMode.QUOTE,
          exchange,
          token,
          sequenceNumber,
          exchangeTimestamp,
          ltp,
          lastTradedQty,
          avgTradedPrice,
          volumeTraded,
          totalBuyQty,
          totalSellQty,
          openPrice, highPrice, lowPrice, closePrice,
        } as QuoteTick;
      }

      if (buffer.length < this.SNAP_QUOTE_PACKET_SIZE) {
        return null;
      }

      const lastTradedTimestamp = Number(buffer.readBigInt64LE(123));
      const openInterest = Number(buffer.readBigInt64LE(131));

      const bestFiveBuy: BestFiveEntry[] = [];
      const bestFiveSell: BestFiveEntry[] = [];

      let offset = 147;
      for (let i = 0; i < this.BEST_FIVE_COUNT; i++) {
        const flag = buffer.readInt16LE(offset);
        const quantity = Number(buffer.readBigInt64LE(offset + 2));
        const price = Number(buffer.readBigInt64LE(offset + 10)) / priceDivisor;
        const orders = buffer.readInt16LE(offset + 18);

        const entry: BestFiveEntry = {
          flag: flag === 1 ? 'BUY' : 'SELL',
          quantity,
          price,
          orders,
        };

        if (flag === 1) {
          bestFiveBuy.push(entry);
        } else {
          bestFiveSell.push(entry);
        }

        offset += this.BEST_FIVE_ENTRY_SIZE;
      }

      const upperCircuit = Number(buffer.readBigInt64LE(347)) / priceDivisor;
      const lowerCircuit = Number(buffer.readBigInt64LE(355)) / priceDivisor;
      const week52High = Number(buffer.readBigInt64LE(363)) / priceDivisor;
      const week52Low = Number(buffer.readBigInt64LE(371)) / priceDivisor;

      return {
        type: 'tick',
        mode: SubscriptionMode.SNAP_QUOTE,
        exchange,
        token,
        sequenceNumber,
        exchangeTimestamp,
        ltp,
        lastTradedQty,
        avgTradedPrice,
        volumeTraded,
        totalBuyQty,
        totalSellQty,
        openPrice, highPrice, lowPrice, closePrice,
        lastTradedTimestamp,
        openInterest,
        bestFiveBuy,
        bestFiveSell,
        upperCircuit,
        lowerCircuit,
        week52High,
        week52Low,
      } as SnapQuoteTick;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`[AngelOneParser] Critical parsing failure: ${msg}`, { bufferLength: buffer.length });
      return null;
    }
  }
}
