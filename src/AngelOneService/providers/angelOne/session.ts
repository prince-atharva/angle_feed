import axios from 'axios';
import { Account } from '../../config/types';
import { generateTOTP } from './totp';

export interface SessionData {
  jwtToken: string;
  refreshToken: string;
  feedToken: string;
}

export class AngelOneSession {
  private maxRetries: number;
  private readonly INITIAL_BACKOFF = 1000;

  constructor(private baseUrl: string, maxRetries?: number) {
    this.maxRetries = maxRetries ?? 5;
  }

  async logout(account: Account, jwtToken: string): Promise<boolean> {
    try {
      const response = await axios.post(
        `${this.baseUrl}/rest/secure/angelbroking/user/v1/logout`,
        { clientcode: account.clientCode },
        {
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-PrivateKey': account.apiKey,
            'Authorization': `Bearer ${jwtToken}`,
            'X-SourceID': 'WEB',
            'X-UserType': 'USER',
            'X-ClientLocalIP': '127.0.0.1',
            'X-ClientPublicIP': '127.0.0.1',
            'X-MACAddress': '00:00:00:00:00:00',
          },
        }
      );

      return !!response.data.status;
    } catch {
      return false;
    }
  }

  async login(account: Account): Promise<SessionData> {
    let attempt = 0;
    let lastErrorDetails: { message: string, code?: string } | null = null;

    while (attempt < this.maxRetries) {
      try {
        const totp = generateTOTP(account.totpSecret);
        const response = await axios.post(
          `${this.baseUrl}/rest/auth/angelbroking/user/v1/loginByPassword`,
          {
            clientcode: account.clientCode,
            password: account.password,
            totp: totp,
          },
          {
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'X-PrivateKey': account.apiKey,
              'X-SourceID': 'WEB',
              'X-UserType': 'USER',
              'X-ClientLocalIP': '127.0.0.1',
              'X-ClientPublicIP': '127.0.0.1',
              'X-MACAddress': '00:00:00:00:00:00',
            },
          }
        );

        if (response.data.status && response.data.data) {
          return {
            jwtToken: response.data.data.jwtToken,
            refreshToken: response.data.data.refreshToken,
            feedToken: response.data.data.feedToken,
          };
        }

        lastErrorDetails = {
          message: response.data.message || 'Unknown login error',
          code: response.data.errorcode
        };

      } catch (error) {
        if (axios.isAxiosError(error)) {
          const apiData = error.response?.data;
          lastErrorDetails = {
            message: apiData?.message || error.message || 'Network error',
            code: apiData?.errorcode
          };
        } else {
          const msg = error instanceof Error ? error.message : String(error);
          lastErrorDetails = { message: msg };
        }
      }

      attempt++;
      if (attempt >= this.maxRetries) {
        const codeSuffix = lastErrorDetails?.code ? ` (Code: ${lastErrorDetails.code})` : '';
        throw new Error(`${lastErrorDetails?.message || 'Max login retries reached'}${codeSuffix}`);
      }

      const delay = this.INITIAL_BACKOFF * Math.pow(2, attempt - 1);
      await new Promise(resolve => setTimeout(resolve, delay));
    }

    throw new Error('Login failed');
  }
}
