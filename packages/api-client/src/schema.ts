// Generated from openapi/openapi.json. Do not edit by hand.

export type Account = {
  id: string;
  connectionId: string | null;
  kind: string;
  name: string | null;
  userName: string | null;
  displayName: string | null;
  closedDate: string | null;
  hidden: boolean;
  manual: boolean;
  mask: string | null;
  currency: string;
  balanceCents: number | null;
  availableBalanceCents: number | null;
  creditLimitCents: number | null;
  utilisation: number | null;
  asOf: string | null;
  estimated: boolean;
};

export type Error = {
  error: { code: string; message: string; fields?: { [key: string]: string } };
};

export type AccountNotice = {
  foreignAccountIds: string[];
  unknownAccountIds: string[];
  foreignCurrencies: boolean;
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

export type Holding = {
  id: string;
  accountId: string;
  securityId: string | null;
  name: string | null;
  ticker: string | null;
  date: string;
  quantity: string | null;
  priceCents: number | null;
  valueCents: number;
  costBasisCents: number | null;
  gainCents: number | null;
};

export type InvestmentTransaction = {
  id: string;
  accountId: string;
  securityId: string | null;
  date: string;
  amountCents: number;
  feesCents: number | null;
  quantity: string | null;
  priceCents: number | null;
  action: string | null;
  securityName: string | null;
  ticker: string | null;
};

export type NetWorth = {
  totalCents: number;
  byKind: { [key: string]: number };
  unknownAccountIds: string[];
  foreignAccountIds: string[];
  estimated: boolean;
  estimatedAccountIds: string[];
  notice: string | null;
};

export type Status = {
  version: string;
  dataMode: string;
  plaidKeysSet: boolean;
  secretKeySet: boolean;
  today: string;
};

export type Page<T> = { items: T[]; nextCursor: string | null };

export interface paths {
  "/api/v1/accounts": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: {
          cursor?: string;
          limit?: number;
          includeClosed?: "true" | "false";
          includeHidden?: "true" | "false";
        };
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { items: Account[]; nextCursor: string | null };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: {
        content: {
          "application/json": {
            kind:
              | "checking"
              | "savings"
              | "cash"
              | "credit"
              | "loan"
              | "investment"
              | "property"
              | "other";
            name: string;
            currency?: string;
            balanceCents?: number | null;
            asOf?: string | null;
            creditLimitCents?: number | null;
          };
        };
      };
      responses: {
        201: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { account: Account; batch: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/account-groups": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: {
          includeClosed?: "true" | "false";
          includeHidden?: "true" | "false";
        };
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              groups: { kind: string; items: Account[] }[];
              notice: AccountNotice;
            };
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/accounts/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Account;
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: {
        content: {
          "application/json": {
            userName?: string | null;
            hidden?: boolean;
            closed?: boolean;
            closedDate?: string | null;
            name?: string;
            kind?:
              | "checking"
              | "savings"
              | "cash"
              | "credit"
              | "loan"
              | "investment"
              | "property"
              | "other";
            currency?: string;
            creditLimitCents?: number | null;
            balanceCents?: number | null;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { account: Account; batch: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    trace?: never;
  };
  "/api/v1/accounts/{id}/balances": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: { from?: string; to?: string };
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              items: {
                date: string;
                balanceCents: number | null;
                estimated: boolean;
              }[];
            };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    put: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: {
        content: {
          "application/json": { date: string; balanceCents: number | null };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { account: Account; batch: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/category-groups": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: { cursor?: string; limit?: number };
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              items: CategoryGroup[];
              nextCursor: string | null;
            };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/healthz": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { ok: true };
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/holdings": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: { accountId?: string; combined?: "true" | "false" };
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { items: Holding[] };
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/investment-transactions": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: { cursor?: string; limit?: number; accountId?: string };
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              items: InvestmentTransaction[];
              nextCursor: string | null;
            };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/net-worth": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": NetWorth;
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/net-worth/history": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: {
          from?: string;
          to?: string;
          interval?: "day" | "week" | "month";
        };
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              interval: "day" | "week" | "month";
              from: string | null;
              to: string;
              notice: string | null;
              points: {
                date: string;
                totalCents: number;
                byKind: { [key: string]: number };
                unknownAccountIds: string[];
                foreignAccountIds: string[];
                estimated: boolean;
                estimatedAccountIds: string[];
                joinedAccountIds: string[];
              }[];
            };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/status": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Status;
          };
        };
      };
    };
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
}
