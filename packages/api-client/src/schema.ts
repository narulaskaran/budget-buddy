// Generated from openapi/openapi.json. Do not edit by hand.

export type Status = {
  version: string;
  dataMode: string;
  plaidKeysSet: boolean;
  secretKeySet: boolean;
  today: string;
};

export type Account = {
  id: string;
  connectionId: string | null;
  kind: string;
  name: string | null;
  userName: string | null;
  closedDate: string | null;
  mask: string | null;
  currency: string;
  balanceCents: number | null;
  availableBalanceCents: number | null;
  creditLimitCents: number | null;
  asOf: string | null;
};

export type Error = {
  error: {
    code: string;
    message: string;
    fields?: {
      [key: string]: string;
    };
  };
};

export type CategoryGroup = {
  id: string;
  name: string;
  emoji: string | null;
  colour: string | null;
  position: number;
  excluded: boolean;
  categories: Category[];
};

export type Category = {
  id: string;
  groupId: string;
  name: string;
  emoji: string | null;
  colour: string | null;
  position: number;
  excluded: boolean;
  rolloverStartMonth: string | null;
};

export type Page<T> = { items: T[]; nextCursor: string | null };
