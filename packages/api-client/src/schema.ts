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

export type Activity = {
  id: string;
  at: string;
  actor: "user" | "agent";
  agent: { id: string; name: string } | null;
  title: string;
  count: number;
  lines: ActivityLine[];
  undo: boolean;
  undone: boolean;
};

export type ActivityLine = {
  transactionId: string | null;
  subject: string;
  what: string;
  before: string | null;
  after: string | null;
};

export type Agent = {
  id: string;
  name: string;
  scope: "read" | "suggest" | "write";
  createdAt: string;
  lastUsedAt: string | null;
};

export type AnalyticsResult =
  | AnalyticsQueryResult
  | AnalyticsCashFlow
  | AnalyticsOverview
  | AnalyticsUnusual;

export type AnalyticsQueryResult = {
  kind: "query";
  measure: "spending" | "income" | "net" | "count" | "average";
  date: "cash" | "budget";
  range: { from: string; to: string };
  previousRange?: { from: string; to: string };
  groupBy: (
    | "category"
    | "group"
    | "merchant"
    | "account"
    | "tag"
    | "type"
    | "day"
    | "week"
    | "month"
    | "year"
  )[];
  total: number;
  previousTotal?: number;
  groups: AnalyticsGroup[];
  rowsCountTwice: boolean;
  foreignCount: number;
};

export type AnalyticsGroup = {
  key: string | null;
  label: string;
  other?: true;
  value: number;
  previous?: number;
  groups?: AnalyticsSubgroup[];
};

export type AnalyticsSubgroup = {
  key: string | null;
  label: string;
  other?: true;
  value: number;
  previous?: number;
};

export type AnalyticsCashFlow = {
  kind: "cash-flow";
  date: "cash" | "budget";
  range: { from: string; to: string };
  incomeCents: number;
  spendingCents: number;
  leftCents: number;
  previous?: {
    range: { from: string; to: string };
    incomeCents: number;
    spendingCents: number;
  };
  firstDate: string | null;
  nodes: {
    id: string;
    kind: "income" | "total" | "group" | "category" | "left" | "shortfall";
    label: string;
    key: string | null;
    cents: number;
  }[];
  links: { source: string; target: string; cents: number }[];
  unpaired: { outCents: number; inCents: number };
  foreignCount: number;
};

export type AnalyticsOverview = {
  kind: "overview";
  today: string;
  summary: MonthSummary;
  pace: {
    day: number;
    spentCents: number | null;
    ceilingCents: number | null;
  }[];
  projection: { totalCents: number; months: string[] } | null;
  reviewCount: number;
  budgets: {
    categoryId: string;
    name: string;
    effectiveCents: number;
    netSpendCents: number;
    expectedCents: number;
    remainingCents: number;
  }[];
  bills: {
    id: string;
    recurringId: string;
    name: string;
    dueDate: string;
    amountCents: number;
    status: "expected" | "overdue";
    categoryId: string | null;
    scheduled: boolean;
  }[];
  missedCharges: {
    id: string;
    merchant: string;
    amountCents: number;
    dueDate: string;
    daysLate: number;
    possibleCount: number;
  }[];
  net: { incomeCents: number; spendingCents: number; netCents: number };
};

export type MonthSummary = {
  month: string;
  day: number;
  daysInMonth: number;
  mode: "budget" | "no-budget";
  netSpendCents: number;
  nonRecurringSpendCents: number;
  spentToDateCents: number;
  recurringPaidCents: number;
  recurringExpectedCents: number;
  expectedBackCents: number;
  budgetCents: number | null;
  freeToSpendCents: number | null;
  paceCeilingCents: number | null;
  unbudgetedSpendCents: number;
  unansweredOutCents: number;
  unansweredInCents: number;
  categories: {
    categoryId: string;
    budgeted: boolean;
    budgetCents: number;
    rolloverInCents: number;
    effectiveCents: number;
    netSpendCents: number;
    recurringSpentCents: number;
    expectedCents: number;
  }[];
  averageCents: number | null;
  averagePaceCents: number | null;
  averageMonths: string[];
  foreignAccountIds: string[];
  billsCents: number;
  daysLeft: number;
};

export type AnalyticsUnusual = { kind: "unusual"; items: UnusualItem[] };

export type UnusualItem = {
  rule: "large-charge" | "new-recurring" | "price-rise" | "category-high";
  why: string;
  date: string;
  amountCents: number;
  usualCents: number | null;
  transactionId: string | null;
  recurringId: string | null;
  categoryId: string | null;
};

export type AnalyticsRequest =
  | AnalyticsQuery
  | AnalyticsCashFlowRequest
  | AnalyticsOverviewRequest
  | AnalyticsUnusualRequest;

export type AnalyticsQuery = {
  kind: "query";
  measure: "spending" | "income" | "net" | "count" | "average";
  range: AnalyticsRange;
  date?: "cash" | "budget";
  filters?: string | { [key: string]: unknown | null };
  includeExcluded?: boolean;
  groupBy?: (
    | "category"
    | "group"
    | "merchant"
    | "account"
    | "tag"
    | "type"
    | "day"
    | "week"
    | "month"
    | "year"
  )[];
  compare?: "previous-period" | "last-year";
  sort?: "value-desc" | "value-asc" | "label";
  limit?: number;
};

export type AnalyticsRange =
  | { from: string; to: string }
  | {
      last: number;
      unit: "day" | "week" | "month" | "year";
      until?: "end" | "today" | "last";
    };

export type AnalyticsCashFlowRequest = {
  kind: "cash-flow";
  range: AnalyticsRange;
  date?: "cash" | "budget";
  filters?: string | { [key: string]: unknown | null };
  includeExcluded?: boolean;
  compare?: "previous-period" | "last-year";
};

export type AnalyticsOverviewRequest = { kind: "overview" };

export type AnalyticsUnusualRequest = { kind: "unusual" };

export type Budgets = {
  month: string;
  budgetingOff: boolean;
  planned: boolean;
  uncategorizedSpendCents: number;
  groups: {
    groupId: string;
    spentCents: number;
    budgetedSpentCents: number;
    limitCents: number;
  }[];
  items: CategoryBudget[];
  batch?: string | null;
};

export type CategoryBudget = {
  categoryId: string;
  budgeted: boolean;
  budgetCents: number;
  rolloverInCents: number;
  effectiveCents: number;
  netSpendCents: number;
  recurringSpentCents: number;
  expectedCents: number;
  source: "this-month" | "from-now-on" | null | null;
  baselineCents: number | null;
  overrideCents: number | null;
  rolloverStartMonth: string | null;
  leftCents: number;
  payoffMonths: number | null;
  nextMonthCents: number | null;
  nextChangeMonth: string | null;
};

export type Backups = {
  folder: string;
  items: BackupCopy[];
  lastAttempt: { ok: boolean; at: string; message: string | null } | null;
  warning: "failed" | "missing" | "old" | null | null;
};

export type BackupCopy = {
  name: string;
  at: string;
  sizeBytes: number;
  upgrade: boolean;
  damaged: boolean;
  kept: "daily" | "weekly" | "upgrade" | "extra";
};

export type CategoryGroup = {
  id: string;
  name: string;
  emoji: string | null;
  colour: string | null;
  position: number;
  excluded: boolean;
  type: "regular" | "income" | "transfer";
  categories: Category[];
  batch?: string | null;
};

export type Category = {
  id: string;
  groupId: string;
  name: string;
  emoji: string | null;
  colour: string | null;
  position: number;
  excluded: boolean;
  type: "regular" | "income" | "transfer";
  rolloverStartMonth: string | null;
  batch?: string | null;
};

export type Dashboard = {
  id: string;
  name: string;
  widgets: {
    id: string;
    viewId: string;
    size: "small" | "medium" | "large" | "full";
  }[];
};

export type Connections = {
  demo: boolean;
  banks: Bank[];
  used: number;
  limit: number;
  setup: "missing" | "locked" | "ready";
  environment: "sandbox" | "production" | null | null;
  session: { id: string; expiresAt: string } | null;
};

export type Bank = {
  id: string;
  name: string;
  accounts: string[];
  last: string | null;
  state: string;
  status: string;
  action: "Repair" | "Sync" | "Renew consent" | null | null;
  environment: string;
  message: string | null;
  consentExpiresAt: string | null;
};

export type LinkSession = {
  sessionId: string;
  linkToken: string;
  expiresAt: string;
  used: number;
  existing: Bank[];
};

export type LinkCompletion = {
  status: "linked" | "repaired" | "duplicate" | "unresolved";
  connectionId?: string;
  duplicate?: { connectionId: string; name: string };
  message?: string;
};

export type LinkResult = {
  publicToken?: string;
  institutionId?: string | null;
  institutionName?: string | null;
  accounts?: { name: string; mask: string | null }[];
  confirmDuplicate?: boolean;
};

export type RepairSession = {
  sessionId: string;
  linkToken: string;
  expiresAt: string;
};

export type Holding = {
  id: string;
  accountId: string;
  currency: string;
  securityId: string | null;
  name: string | null;
  ticker: string | null;
  date: string;
  quantity: string | null;
  priceCents: number | null;
  valueCents: number | null;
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

export type Learning = {
  available: boolean;
  on: boolean;
  learnedAt: string | null;
  typeLabels: number;
  categoryLabels: number;
  unconfirmed: number;
};

export type Mail = {
  available: boolean;
  checking: boolean;
  mailbox: {
    address: string;
    checkedAt: string | null;
    error: string | null;
    signInAgain: boolean;
    unsigned: number;
  } | null;
};

export type NetWorth = {
  totalCents: number;
  assetsCents: number;
  debtsCents: number;
  byKind: { [key: string]: number };
  unknownAccountIds: string[];
  foreignAccountIds: string[];
  estimated: boolean;
  estimatedAccountIds: string[];
  notice: string | null;
};

export type OverviewPage = {
  today: string;
  summary: MonthSummary;
  pace: {
    day: number;
    spentCents: number | null;
    ceilingCents: number | null;
  }[];
  projection: { totalCents: number; months: string[] } | null;
  reviewCount: number;
  budgets: {
    categoryId: string;
    name: string;
    effectiveCents: number;
    netSpendCents: number;
    expectedCents: number;
    remainingCents: number;
  }[];
  bills: {
    id: string;
    recurringId: string;
    name: string;
    dueDate: string;
    amountCents: number;
    status: "expected" | "overdue";
    categoryId: string | null;
    scheduled: boolean;
  }[];
  missedCharges: {
    id: string;
    merchant: string;
    amountCents: number;
    dueDate: string;
    daysLate: number;
    possibleCount: number;
  }[];
  net: { incomeCents: number; spendingCents: number; netCents: number };
  pending: {
    count: number;
    chargesCents: number;
    creditsCents: number;
    foreignCount: number;
  };
  hasAccounts: boolean;
  review: (ReviewItem & { suggestedCategoryId: string | null })[];
  unusual: UnusualItem[];
  categories: {
    id: string;
    name: string;
    emoji: string;
    colour: string | null;
    type: "regular" | "income" | "transfer";
  }[];
  connections: Bank[];
  backups: {
    kind: "failed" | "missing" | "old";
    latestAt: string | null;
    message: string | null;
  } | null;
};

export type Suggestion = {
  categoryId: string;
  reason: string | null;
  agent: string;
} | null;

export type ReviewItem = {
  id: string;
  date: string;
  amountCents: number;
  merchant: string;
  description: string;
  parties: string[];
  accountId: string;
  categoryId: string | null;
  type: string | null;
  typeReason: string | null;
  pending: boolean;
  why: string[];
  likelyCategories: { id: string; name: string; count: number }[];
  question: "own-account-or-spending" | null;
  suggestion: Suggestion;
  guess: {
    type: "regular" | "income" | "transfer";
    typeConfidence: number;
    categoryId: string | null;
    categoryConfidence: number;
  } | null;
};

export type Recurring = {
  id: string;
  name: string;
  merchant: string | null;
  interval:
    | "weekly"
    | "biweekly"
    | "semimonthly"
    | "monthly"
    | "quarterly"
    | "yearly"
    | null
    | null;
  amountCents: number | null;
  expectedCreditCents: number | null;
  shareLeftOut: boolean;
  categoryId: string | null;
  decision: "suggested" | "confirmed" | "dismissed" | null | null;
  priceChanged: boolean;
  priceChange: {
    oldAmountCents: number;
    newAmountCents: number;
    date: string;
  } | null;
  nextDate: string | null;
  yearlyCostCents: number | null;
  stopped: boolean;
  ended: boolean;
  varying: boolean;
  yearlyIncomeCents: number | null;
  chargeCategoryId: string | null;
};

export type RecurringOccurrence = {
  id: string;
  recurringId: string;
  dueDate: string;
  amountCents: number;
  categoryId: string | null;
  status: "expected" | "matched" | "skipped" | "overdue";
  matchedTransactionId: string | null;
  credit: boolean;
};

export type ScheduledCharge = {
  id: string;
  merchant: string;
  amountCents: number;
  dueDate: string;
  state: "expected" | "missed" | "matched" | "cancelled";
  accountId: string | null;
  categoryId: string | null;
  note: string | null;
  recurringId: string | null;
  billName: string | null;
  matched: {
    transactionId: string;
    date: string;
    amountCents: number;
    merchant: string;
  } | null;
  daysLate: number | null;
  possible: {
    transactionId: string;
    why: "same-amount" | "same-merchant" | "both";
    date: string;
    amountCents: number;
    merchant: string;
  }[];
};

export type RecurringCharge = {
  transactionId: string;
  accountId: string;
  date: string;
  amountCents: number;
};

export type Rule = {
  id: string;
  name: string;
  priority: number;
  conditions: RuleConditions;
  actions: RuleActions;
  stop: boolean;
  enabled: boolean;
  offReason: string | null;
};

export type RuleConditions =
  { all: RuleCondition[] } | { any: RuleCondition[] };

export type RuleCondition = {
  field:
    | "description"
    | "merchant"
    | "amount"
    | "direction"
    | "account"
    | "type"
    | "note";
  op: "eq" | "contains" | "startsWith" | "matches" | "between";
  value: string | number | { minCents?: number; maxCents?: number };
  not?: boolean;
};

export type RuleActions = {
  categoryId?: string;
  type?: "regular" | "income" | "transfer";
  merchant?: string;
  tags?: string[];
  note?: string;
  excluded?: boolean;
  reviewed?: boolean;
};

export type RulePreview = {
  count: number;
  protectedCount: number;
  matchCount: number | null;
  matchChanged: number | null;
  matchHeld: number | null;
  sample: RuleSample[];
  heldSample: RuleSample[];
  token: string;
};

export type RuleSample = {
  id: string;
  date: string;
  amountCents: number;
  description: string;
  before: RuleValues;
  after: RuleValues;
  held: (
    | "category"
    | "merchant"
    | "notes"
    | "excluded"
    | "reviewed"
    | "type"
    | "tags"
    | "split"
  )[];
  matched: boolean;
};

export type RuleValues = {
  merchant: string;
  categoryId: string | null;
  type: string | null;
  note: string | null;
  excluded: boolean;
  reviewed: boolean;
  tagIds: string[];
};

export type StartDate = {
  date: string | null;
  firstDate: string | null;
  hidden: number;
};

export type Status = {
  version: string;
  dataMode: string;
  plaidKeysSet: boolean;
  secretKeySet: boolean;
  today: string;
};

export type SyncReport = {
  connectionId: string;
  ok: boolean;
  cursor?: string;
  error?: string;
};

export type SyncRequest = { connectionId?: string };

export type Tag = { id: string; name: string };

export type TransactionListItem = {
  id: string;
  date: string;
  amountCents: number;
  merchant: string;
  description: string;
  accountId: string;
  currency: string;
  categoryId: string | null;
  categorySource: string;
  type: string | null;
  pending: boolean;
  excluded: boolean;
  needsReview: boolean;
  reviewed: boolean;
  notes: string | null;
  bankNote: string | null;
  spreadMonths: number;
  tags: { id: string; name: string }[];
  typeReason: string | null;
  splits: { categoryId: string | null; amountCents: number }[];
  recurring: boolean;
};

export type TransactionTotals = {
  count: number;
  moneyInCents: number;
  moneyOutCents: number;
  netCents: number;
  netSpendCents: number;
  foreignCount: number;
  filters: string;
};

export type TransactionDetail = {
  id: string;
  date: string;
  amountCents: number;
  merchant: string;
  merchantSource: string;
  bankMerchant: string;
  description: string;
  notes: string | null;
  bankNote: string | null;
  accountId: string;
  currency: string;
  categoryId: string | null;
  categorySource: string;
  userType: string | null;
  ruleType: string | null;
  type: string | null;
  typeReason: string | null;
  pending: boolean;
  excluded: boolean;
  needsReview: boolean;
  reviewed: boolean;
  spreadMonths: number;
  refundOf: string | null;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
  splits: {
    id: string;
    categoryId: string | null;
    amountCents: number;
    excluded: boolean;
    flagged: boolean;
  }[];
  tags: { id: string; name: string }[];
  pair: { id: string; partnerId: string; derived: boolean } | null;
  recurring: {
    id: string;
    recurringId: string;
    name: string;
    dueDate: string;
    status: string;
    amountCents: number;
  } | null;
  authorizedDate: string | null;
  bankDetails: {
    place: string | null;
    store: string | null;
    website: string | null;
    parties: string[];
  } | null;
  refunds: { id: string }[];
  venmo: LinePayment;
  suggestion: Suggestion;
  history: {
    batchId: string;
    at: string;
    shared: boolean;
    actor: string;
    agent: string | null;
    entity: string;
    rowId: string;
    field: string;
    before: string;
    after: string;
  }[];
};

export type LinePayment = {
  payment: {
    id: string;
    kind: "paid" | "received" | "cash-out";
    person: string | null;
    note: string | null;
    amountCents: number;
    date: string;
    transactionId: string | null;
  } | null;
  parts: {
    id: string;
    kind: "paid" | "received" | "cash-out";
    person: string | null;
    note: string | null;
    amountCents: number;
    date: string;
    transactionId: string | null;
  }[];
  exact: boolean;
  choices: {
    id: string;
    kind: "paid" | "received" | "cash-out";
    person: string | null;
    note: string | null;
    amountCents: number;
    date: string;
    transactionId: string | null;
  }[];
  declined: boolean;
} | null;

export type SavedView = {
  id: string;
  name: string;
  show: "bars" | "line" | "donut" | "table" | "figure";
  query: SavedQuery;
  missing: {
    kind: "category" | "group" | "account" | "tag";
    id: string;
    name: string | null;
  }[];
};

export type SavedQuery = {
  measure: "spending" | "income" | "net" | "count" | "average";
  range: AnalyticsRange;
  date?: "cash" | "budget";
  filters?: string | { [key: string]: unknown | null };
  includeExcluded?: boolean;
  groupBy?: (
    | "category"
    | "group"
    | "merchant"
    | "account"
    | "tag"
    | "type"
    | "day"
    | "week"
    | "month"
    | "year"
  )[];
  compare?: "previous-period" | "last-year";
  sort?: "value-desc" | "value-asc" | "label";
  limit?: number;
};

export type Webhook = {
  available: boolean;
  webhook: {
    address: string;
    connectedAt: string;
    waiting: number;
    lastSentAt: string | null;
    error: string | null;
  } | null;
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
        query?: {
          from?: string;
          to?: string;
          interval?: "day" | "week" | "month";
        };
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
              change: {
                fromDate: string;
                toDate: string;
                cents: number;
              } | null;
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
  "/api/v1/activity": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: { cursor?: string; limit?: number; by?: string };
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
              items: Activity[];
              nextCursor: string | null;
              agents: { id: string; name: string }[];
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
  "/api/v1/activity/{id}": {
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
            "application/json": Activity;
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
  "/api/v1/agents": {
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
            "application/json": { items: Agent[] };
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
            name: string;
            scope: "read" | "suggest" | "write";
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { agent: Agent; token: string };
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
  "/api/v1/agents/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete: {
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
            "application/json": { id: string };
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
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/analytics": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody: { content: { "application/json": AnalyticsRequest } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": AnalyticsResult;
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
  "/api/v1/budgets": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query: { month: string };
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Budgets;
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
  "/api/v1/budgets/suggestions": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query: { month: string };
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
              month: string;
              months: string[];
              applied: boolean;
              items: { categoryId: string; amountCents: number | null }[];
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
  "/api/v1/budgets/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: {
        content: {
          "application/json": {
            month: string;
            amountCents?: number;
            scope?: "this-month" | "from-now-on";
            rollover?: { mode: "on" | "off" | "reset"; month: string };
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Budgets;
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
    delete: {
      parameters: {
        query: { month: string; scope: "this-month" | "from-now-on" };
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Budgets;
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
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/budgets/apply": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
            month: string;
            items: { categoryId: string; amountCents: number }[];
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Budgets;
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/categories/{id}/rollover": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
          "application/json": { mode: "on" | "off" | "reset"; month?: string };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              id: string;
              groupId: string;
              name: string;
              emoji: string | null;
              colour: string | null;
              position: number;
              excluded: boolean;
              rolloverStartMonth: string | null;
              batch?: string | null;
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
    trace?: never;
  };
  "/api/v1/spending-average": {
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
            "application/json": { months: number };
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
        path?: never;
        cookie?: never;
      };
      requestBody: { content: { "application/json": { months: number } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { months: number; batch: string | null };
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
    trace?: never;
  };
  "/api/v1/budgeting": {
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
            "application/json": { off: boolean };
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
        path?: never;
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { off: boolean } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { off: boolean; batch?: string | null };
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
    trace?: never;
  };
  "/api/v1/backups": {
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
            "application/json": Backups;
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
    post: {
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
            "application/json": Backups;
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        500: {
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
            name: string;
            emoji?: string | null;
            colour?: string | null;
            position?: number;
            excluded?: boolean;
            type?: "regular" | "income" | "transfer";
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": CategoryGroup;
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
  "/api/v1/category-groups/order": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { ids: string[] } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { batch: string | null };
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
  "/api/v1/category-groups/{id}/order": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { ids: string[] } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { batch: string | null };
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
  "/api/v1/categories/{id}/usage": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: { intoId?: string; month?: string };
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
              month: string;
              spentCents: number;
              budgetCents: number | null;
              intoExcluded: boolean;
              inUse: boolean;
              transactions: number;
              recurrings: number;
              rules: number;
              restartsRollover: boolean;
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
  "/api/v1/category-groups/{id}": {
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
            "application/json": CategoryGroup;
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
    delete: {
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
            "application/json": {
              id: string;
              deleted: boolean;
              batch?: string | null;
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
            name?: string;
            emoji?: string | null;
            colour?: string | null;
            position?: number;
            excluded?: boolean;
            type?: "regular" | "income" | "transfer";
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": CategoryGroup;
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
  "/api/v1/category-groups/{id}/merge": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { intoId: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": CategoryGroup;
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/categories/{id}": {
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
            "application/json": Category;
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
    delete: {
      parameters: {
        query?: { moveToId?: string };
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json":
              | Category
              | { id: string; deleted: boolean; batch?: string | null };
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
            name?: string;
            emoji?: string | null;
            colour?: string | null;
            position?: number;
            excluded?: boolean;
            groupId?: string;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Category;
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
  "/api/v1/categories": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
            name: string;
            emoji?: string | null;
            colour?: string | null;
            position?: number;
            excluded?: boolean;
            groupId: string;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Category;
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/categories/{id}/merge": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { intoId: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Category;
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/dashboards": {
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
              items: Dashboard[];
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
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody: {
        content: {
          "application/json":
            | {
                name: string;
                widgets?: {
                  id?: string;
                  viewId: string;
                  size: "small" | "medium" | "large" | "full";
                }[];
              }
            | { starter: true };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { dashboard: Dashboard; batch: string };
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
  "/api/v1/dashboards/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete: {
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
            "application/json": { batch: string };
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
    options?: never;
    head?: never;
    patch: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody: {
        content: {
          "application/json": {
            name?: string;
            widgets?: {
              id?: string;
              viewId: string;
              size: "small" | "medium" | "large" | "full";
            }[];
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { dashboard: Dashboard; batch: string };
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
  "/api/v1/demo": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": { demo: boolean };
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    delete: {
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
            "application/json": { demo: boolean };
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/connections": {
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
            "application/json": Connections;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/connections/unlock": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody: { content: { "application/json": { code: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { ok: true; message: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/connections/link": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody: {
        content: { "application/json": { product: "bank" | "investment" } };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": LinkSession;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/connections/link/{sessionId}/complete": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { sessionId: string };
        cookie?: never;
      };
      requestBody: { content: { "application/json": LinkResult } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": LinkCompletion;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/connections/link/{sessionId}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete: {
      parameters: {
        query?: never;
        header?: never;
        path: { sessionId: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { ok: true; message: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/connections/{connectionId}/repair": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { connectionId: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": RepairSession;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/connections/{connectionId}/disconnect": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { connectionId: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { ok: true; message: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/connections/{connectionId}/remove": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { connectionId: string };
        cookie?: never;
      };
      requestBody: { content: { "application/json": { name: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { ok: true; message: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        403: {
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        502: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/exports/transactions.csv": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: {
          filters?: string;
          search?: string;
          from?: string;
          to?: string;
          date?: string;
          accounts?: string;
          categories?: string;
          groups?: string;
          tags?: string;
          minAmount?: string;
          maxAmount?: string;
          types?: string;
          pending?: string;
          excluded?: string;
          needsReview?: string;
          unanswered?: string;
          uncategorized?: string;
          "not.search"?: string;
          "not.accounts"?: string;
          "not.categories"?: string;
          "not.groups"?: string;
          "not.tags"?: string;
          "not.types"?: string;
          "not.pending"?: string;
          "not.excluded"?: string;
          "not.needsReview"?: string;
          "not.unanswered"?: string;
          "not.uncategorized"?: string;
          "not.dates"?: string;
          "not.amount"?: string;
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
            "text/csv": string;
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
  "/api/v1/exports/everything.json": {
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
            "application/json": string;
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
  "/api/v1/learning": {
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
            "application/json": Learning;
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
        path?: never;
        cookie?: never;
      };
      requestBody: { content: { "application/json": { on: boolean } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Learning;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    trace?: never;
  };
  "/api/v1/mail": {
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
            "application/json": Mail;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/mail/sign-in": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody: {
        content: {
          "application/json": { clientId?: string; clientSecret?: string };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { url: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/mail/sign-in/finish": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody: { content: { "application/json": { address: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Mail;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/mail/check": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": Mail;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/mail/disconnect": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": { ok: true; message: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/months/{month}": {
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
        path: { month: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": MonthSummary;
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
              change: {
                fromDate: string;
                toDate: string;
                cents: number;
                joinedCents: number;
                joinedAccountIds: string[];
                byKind: { [key: string]: number };
              } | null;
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
  "/api/v1/overview": {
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
            "application/json": OverviewPage;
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
  "/api/v1/review": {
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
              items: ReviewItem[];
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
  "/api/v1/review/{id}/answer": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: {
        content: {
          "application/json": {
            choice: "own-account" | "spending" | "income" | "exclude";
            remember?: boolean;
            categoryId?: string | null;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              id: string;
              batch: string;
              ruleId: string | null;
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/recurrings": {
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
              items: Recurring[];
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
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: {
        content: {
          "application/json":
            | {
                transactionId: string;
                interval?:
                  | "weekly"
                  | "biweekly"
                  | "semimonthly"
                  | "monthly"
                  | "quarterly"
                  | "yearly";
              }
            | {
                name: string;
                amountCents: number;
                interval:
                  | "weekly"
                  | "biweekly"
                  | "semimonthly"
                  | "monthly"
                  | "quarterly"
                  | "yearly";
                nextDate: string;
                categoryId?: string | null;
                expectedCreditCents?: number | null;
              };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Recurring & { batch: string | null };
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
        409: {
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
  "/api/v1/recurrings/summary": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: { month?: string };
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
              month: string;
              upcoming: (RecurringOccurrence & {
                income: boolean;
                name: string;
                paidCents: number | null;
                paidDate: string | null;
              })[];
              paid: (RecurringOccurrence & {
                income: boolean;
                name: string;
                paidCents: number | null;
                paidDate: string | null;
              })[];
              overdue: (RecurringOccurrence & {
                income: boolean;
                name: string;
                paidCents: number | null;
                paidDate: string | null;
              })[];
              scheduled: ScheduledCharge[];
              stillToComeCents: number;
              yearly: {
                items: { id: string; name: string; yearlyCostCents: number }[];
                totalCents: number;
                income: {
                  id: string;
                  name: string;
                  yearlyIncomeCents: number;
                }[];
                incomeCents: number;
              };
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
  "/api/v1/recurrings/suggestions": {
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
            "application/json": {
              items: (Recurring & {
                reason: string;
                charges: RecurringCharge[];
              })[];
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
  "/api/v1/recurrings/{id}": {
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
            "application/json": Recurring & {
              occurrences: RecurringOccurrence[];
              charges: RecurringCharge[];
            };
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
            name?: string;
            categoryId?: string | null;
            amountCents?: number;
            interval?:
              | "weekly"
              | "biweekly"
              | "semimonthly"
              | "monthly"
              | "quarterly"
              | "yearly";
            nextDate?: string;
            expectedCreditCents?: number | null;
            shareLeftOut?: boolean;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Recurring & { batch: string | null };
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
  "/api/v1/recurrings/{id}/confirm": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": Recurring & { batch: string | null };
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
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
  "/api/v1/recurrings/{id}/dismiss": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": { ok: true; batch: string | null };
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/recurrings/{id}/stop": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": { ok: true; batch: string | null };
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/recurring-occurrences/{id}/match": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody: {
        content: { "application/json": { transactionId: string } };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { ok: true; batch: string | null };
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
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
  "/api/v1/recurring-occurrences/{id}/skip": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": { ok: true; batch: string | null };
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/scheduled-charges": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query?: {
          state?:
            "open" | "expected" | "missed" | "matched" | "cancelled" | "all";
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
            "application/json": { items: ScheduledCharge[] };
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
            merchant: string;
            amountCents: number;
            dueDate: string;
            accountId?: string | null;
            categoryId?: string | null;
            recurringId?: string | null;
            note?: string | null;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": ScheduledCharge & {
              batch: string | null;
              already: boolean;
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
        409: {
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
  "/api/v1/scheduled-charges/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
            merchant?: string;
            amountCents?: number;
            dueDate?: string;
            accountId?: string | null;
            categoryId?: string | null;
            note?: string | null;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": ScheduledCharge & {
              batch: string | null;
              already: boolean;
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
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    trace?: never;
  };
  "/api/v1/scheduled-charges/{id}/cancel": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": ScheduledCharge & {
              batch: string | null;
              already: boolean;
            };
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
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
  "/api/v1/scheduled-charges/{id}/reconcile": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: {
        content: { "application/json": { transactionId: string } };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": ScheduledCharge & {
              batch: string | null;
              already: boolean;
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
        409: {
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
  "/api/v1/rules": {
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
            "application/json": { items: Rule[]; nextCursor: string | null };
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
            name: string;
            conditions: RuleConditions;
            actions: RuleActions;
            stop?: boolean;
            enabled?: boolean;
            token?: string;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { id: string; batch: string; count: number };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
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
  "/api/v1/rules/counts": {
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
            "application/json": {
              items: { id: string; matched: number; applied: number }[];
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
  "/api/v1/rules/{id}": {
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
            "application/json": Rule;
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
    delete: {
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
            "application/json": { id: string; batch: string };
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
            name?: string;
            conditions?: RuleConditions;
            actions?: RuleActions;
            stop?: boolean;
            enabled?: boolean;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { id: string; batch: string | null };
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
  "/api/v1/rules/order": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { ids: string[] } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { batch: string };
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
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/rules/preview": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
            rule?: {
              name?: string;
              conditions: RuleConditions;
              actions: RuleActions;
              stop?: boolean;
              enabled?: boolean;
              id?: string;
            };
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": RulePreview;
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/rules/apply": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { token: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { count: number; batch: string | null };
          };
        };
        409: {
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
  "/api/v1/start-date": {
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
            "application/json": StartDate;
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
        path?: never;
        cookie?: never;
      };
      requestBody: { content: { "application/json": { date: string | null } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              date: string | null;
              firstDate: string | null;
              hidden: number;
              batch: string | null;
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
  "/api/v1/sync": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: { content: { "application/json": SyncRequest } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { items: SyncReport[] };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
  "/api/v1/tags": {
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
            "application/json": { items: Tag[]; nextCursor: string | null };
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
      requestBody?: { content: { "application/json": { name: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Tag & { batch: string };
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
  "/api/v1/tags/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
      requestBody?: { content: { "application/json": { name: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Tag & { batch: string };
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
    trace?: never;
  };
  "/api/v1/transactions": {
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
          filters?: string;
          search?: string;
          from?: string;
          to?: string;
          date?: string;
          accounts?: string;
          categories?: string;
          groups?: string;
          tags?: string;
          minAmount?: string;
          maxAmount?: string;
          types?: string;
          pending?: string;
          excluded?: string;
          needsReview?: string;
          unanswered?: string;
          uncategorized?: string;
          "not.search"?: string;
          "not.accounts"?: string;
          "not.categories"?: string;
          "not.groups"?: string;
          "not.tags"?: string;
          "not.types"?: string;
          "not.pending"?: string;
          "not.excluded"?: string;
          "not.needsReview"?: string;
          "not.unanswered"?: string;
          "not.uncategorized"?: string;
          "not.dates"?: string;
          "not.amount"?: string;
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
              items: TransactionListItem[];
              nextCursor: string | null;
              filters: string;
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
  "/api/v1/transactions/totals": {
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
          filters?: string;
          search?: string;
          from?: string;
          to?: string;
          date?: string;
          accounts?: string;
          categories?: string;
          groups?: string;
          tags?: string;
          minAmount?: string;
          maxAmount?: string;
          types?: string;
          pending?: string;
          excluded?: string;
          needsReview?: string;
          unanswered?: string;
          uncategorized?: string;
          "not.search"?: string;
          "not.accounts"?: string;
          "not.categories"?: string;
          "not.groups"?: string;
          "not.tags"?: string;
          "not.types"?: string;
          "not.pending"?: string;
          "not.excluded"?: string;
          "not.needsReview"?: string;
          "not.unanswered"?: string;
          "not.uncategorized"?: string;
          "not.dates"?: string;
          "not.amount"?: string;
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
            "application/json": TransactionTotals;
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
  "/api/v1/transactions/bulk-preview": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
          "application/json": { ids?: string[]; filters?: unknown | null };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { count: number; ids: string[] };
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
  "/api/v1/transactions/bulk": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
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
            categoryId?: string | null;
            merchant?: string | null;
            notes?: string | null;
            tags?: string[];
            type?: "regular" | "income" | "transfer" | null | null;
            excluded?: boolean | null;
            reviewed?: boolean | null;
            seenCategoryId?: string | null;
            spreadMonths?: 1 | 3 | 6 | 12;
            ids?: string[];
            filters?: unknown | null;
            count: number;
            seen?: { [key: string]: string | null };
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { count: number; batch: string | null };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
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
  "/api/v1/transactions/{id}": {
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
            "application/json": TransactionDetail;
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
            categoryId?: string | null;
            merchant?: string | null;
            notes?: string | null;
            tags?: string[];
            type?: "regular" | "income" | "transfer" | null | null;
            excluded?: boolean | null;
            reviewed?: boolean | null;
            seenCategoryId?: string | null;
            spreadMonths?: 1 | 3 | 6 | 12;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { id: string; batch: string | null };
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
  "/api/v1/transactions/{id}/splits": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: {
        content: {
          "application/json": {
            parts: {
              id?: string;
              categoryId: string | null;
              amountCents: number;
              excluded?: boolean;
            }[];
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { id: string; batch: string };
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
    post?: never;
    delete: {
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
            "application/json": { id: string; batch: string };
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
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/transactions/{id}/venmo": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody: {
        content: { "application/json": { paymentId: string | null } };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { id: string };
          };
        };
        404: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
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
  "/api/v1/undo": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody?: { content: { "application/json": { batchId: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": {
              batch: string;
              skipped: {
                entity: string;
                rowId: string;
                field: string;
                reason: string;
              }[];
              left: { subject: string; what: string; why: string }[];
            };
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
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/views": {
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
              items: SavedView[];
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
    post: {
      parameters: {
        query?: never;
        header?: never;
        path?: never;
        cookie?: never;
      };
      requestBody: {
        content: {
          "application/json": {
            name: string;
            show: "bars" | "line" | "donut" | "table" | "figure";
            query: SavedQuery;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { view: SavedView; batch: string };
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
  "/api/v1/views/{id}": {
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
            "application/json": SavedView;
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
    delete: {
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
            "application/json": { batch: string };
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
    options?: never;
    head?: never;
    patch: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody: {
        content: {
          "application/json": {
            name?: string;
            show?: "bars" | "line" | "donut" | "table" | "figure";
            query?: SavedQuery;
          };
        };
      };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { view: SavedView; batch: string };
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
  "/api/v1/webhook": {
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
            "application/json": Webhook;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
        path?: never;
        cookie?: never;
      };
      requestBody: { content: { "application/json": { url: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": { secret: string };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    post?: never;
    delete: {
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
            "application/json": Webhook;
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
      };
    };
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api/v1/webhook/test": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post: {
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
            "application/json": { ok: boolean; error: string | null };
          };
        };
        400: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        409: {
          headers: { [name: string]: unknown };
          content: {
            "application/json": Error;
          };
        };
        503: {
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
}
