import axios from 'axios';
import { ExchangeType } from '../../config/types';

export interface ScripMasterEntry {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: string;
  lotsize: string;
  instrumenttype: string;
  exch_seg: string;
  tick_size: string;
}

const EXCHANGE_SEGMENT_MAP: Record<string, ExchangeType> = {
  'NSE': ExchangeType.NSE_CM,
  'NFO': ExchangeType.NSE_FO,
  'BSE': ExchangeType.BSE_CM,
  'BFO': ExchangeType.BSE_FO,
  'MCX': ExchangeType.MCX_FO,
  'NCX': ExchangeType.NCX_FO,
  'CDS': ExchangeType.CDE_FO,
};

const EXCHANGE_TYPE_TO_SEGMENT: Record<ExchangeType, string> = {
  [ExchangeType.NSE_CM]: 'NSE',
  [ExchangeType.NSE_FO]: 'NFO',
  [ExchangeType.BSE_CM]: 'BSE',
  [ExchangeType.BSE_FO]: 'BFO',
  [ExchangeType.MCX_FO]: 'MCX',
  [ExchangeType.NCX_FO]: 'NCX',
  [ExchangeType.CDE_FO]: 'CDS',
};

export async function fetchScripMaster(
  scripMasterUrl: string,
  retries = 3,
  baseDelay = 2000
): Promise<ScripMasterEntry[]> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await axios.get<ScripMasterEntry[]>(
        scripMasterUrl,
        {
          timeout: 60000,
          headers: {
            'Accept': 'application/json',
          },
        }
      );
      return response.data;
    } catch (error) {
      if (attempt === retries) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new Error(`ScripMaster fetch failed after ${retries} attempts: ${msg}`);
      }
      const delay = baseDelay * Math.pow(2, attempt - 1) + Math.random() * 1000;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw new Error('Unreachable code');
}

export function filterByExchangeTypes(
  entries: ScripMasterEntry[],
  exchangeTypes: ExchangeType[]
): ScripMasterEntry[] {
  const segments = exchangeTypes.map(et => EXCHANGE_TYPE_TO_SEGMENT[et]);
  return entries.filter(entry => segments.includes(entry.exch_seg));
}

export function groupTokensByExchange(
  entries: ScripMasterEntry[]
): Map<ExchangeType, string[]> {
  const grouped = new Map<ExchangeType, string[]>();

  for (const entry of entries) {
    const exchangeType = EXCHANGE_SEGMENT_MAP[entry.exch_seg];
    if (exchangeType !== undefined) {
      const tokens = grouped.get(exchangeType) || [];
      tokens.push(entry.token);
      grouped.set(exchangeType, tokens);
    }
  }

  return grouped;
}

export function extractTokens(entries: ScripMasterEntry[]): string[] {
  return entries.map(entry => entry.token);
}

export function getTokenCount(entries: ScripMasterEntry[]): number {
  return entries.length;
}

export function getExchangeType(segment: string): ExchangeType | undefined {
  return EXCHANGE_SEGMENT_MAP[segment];
}
