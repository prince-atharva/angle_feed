import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { Account } from './types';

const AccountSchema = z.object({
  clientCode: z.string().min(1, "clientCode is required"),
  password: z.string().min(1, "password is required"),
  totpSecret: z.string().min(1, "totpSecret is required"),
  apiKey: z.string().min(1, "apiKey is required"),
});

const AccountsArraySchema = z.array(AccountSchema);

export const validateAccounts = (accounts: object[]): Account[] => {
  const result = AccountsArraySchema.safeParse(accounts);
  if (!result.success) {
    throw new Error(`Invalid accounts format: ${JSON.stringify(result.error.format())}`);
  }
  return result.data;
};

export const loadAccountsFromFile = (filePath: string): Account[] => {
  try {
    const absolutePath = path.resolve(process.cwd(), filePath);

    if (!fs.existsSync(absolutePath)) {
      throw new Error(`Accounts file not found at ${absolutePath}`);
    }

    const fileContent = fs.readFileSync(absolutePath, 'utf-8');
    const jsonData = JSON.parse(fileContent);

    return validateAccounts(jsonData);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Error reading accounts file: ${message}`);
  }
};
