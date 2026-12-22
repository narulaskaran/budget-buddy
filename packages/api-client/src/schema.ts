// Generated from openapi/openapi.json. Do not edit by hand.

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
  error: { code: string; message: string; fields?: { [key: string]: string } };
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
