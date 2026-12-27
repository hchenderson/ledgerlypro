# Tools

Written by `node scripts/tool-docs.mjs` from the server's own tool list. All 14 tools only read.

Every result also has `meta`: the data source, currency (USD), the owner's time zone, today's date there, when the records were read, and warnings about records that could not be read. Amounts come as exact cents (`minor`) and as text. Errors come as `{ "error": { "code", "message" } }` with one of `INVALID_INPUT`, `NOT_FOUND`, `UNAUTHENTICATED`, `FORBIDDEN`, `RATE_LIMITED`, `LEDGER_TOO_LARGE`, `DATA_UNAVAILABLE` or `INTERNAL`. Arguments of the wrong type, and arguments that do not exist, are refused by the protocol library before the tool runs.

## get_accounts

List the person's Ledgerly accounts with their IDs, types and roles. Use it first to turn an account name into an ID for other tools. For balances, use get_account_balances.

Permission: `accounts:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `include_archived` | boolean | `false` | Also list archived accounts. |

Returns: `accounts`

## get_account_balances

Get account balances and total cash on hand, today or at the end of a past day. Use it for questions like "how much cash do I have?". A balance is the opening balance plus every posted entry, including transfers. Pending entries are not counted. cash_on_hand is money in asset accounts; after_cards subtracts what is owed on credit cards.

Permission: `accounts:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `as_of` | string |  | End of this day, YYYY-MM-DD. Default: today. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |

Returns: `as_of`, `accounts`, `cash_on_hand`, `after_cards`, `entries_without_account`

## get_transactions

Find individual transactions by date, account, category, type, amount or words in the description. Newest first, one page at a time. For totals, use get_expense_summary, get_income_summary or get_cash_flow instead of adding up rows. Without dates it searches the whole ledger.

Permission: `transactions:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `period` | `this_month`, `last_month`, `this_quarter`, `last_quarter`, `year_to_date`, `this_year`, `last_year`, `custom` |  | A named period in the owner's time zone. Use custom, or just give the dates, for anything else. |
| `start_date` | string |  | First day, YYYY-MM-DD, included. |
| `end_date` | string |  | Last day, YYYY-MM-DD, included. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |
| `category_ids` | list of strings |  | Only these categories and everything under them. IDs come from get_categories. |
| `types` | list of `income`, `expense`, `transfer` |  |  |
| `status` | `posted`, `pending`, `all` | `all` |  |
| `search` | string |  | Words that must all appear in the description, merchant or category. |
| `min_amount_minor` | integer |  | Smallest amount, in cents. |
| `max_amount_minor` | integer |  | Largest amount, in cents. |
| `sort_by` | `date`, `amount`, `description` | `date` |  |
| `sort_order` | `asc`, `desc` | `desc` |  |
| `limit` | integer | `25` | Rows per page, up to 100. |
| `cursor` | string |  | next_cursor from the previous page. Repeat the same filters with it. |

Returns: `period`, `transactions`, `paging`

## get_transaction_details

Get everything about one transaction: its split lines, linked refunds, the other side of a transfer and review status. Needs an ID from get_transactions or get_uncategorized_transactions.

Permission: `transactions:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `transaction_id` | string | required |  |

Returns: `transaction`, `splits`, `split_adds_up`, `refund_of`, `refunds`, `refundable_remaining`, `transfer`, `recurring_schedule_id`, `authorized_date`, `review_status`, `possible_transfer`

## get_categories

List the income and expense categories with their IDs and full paths, such as "Facilities > Utilities > Electric". Use it to turn a category name into an ID. Asking other tools for a parent category includes everything under it.

Permission: `categories:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `type` | `income`, `expense` |  |  |
| `search` | string |  | Words that must appear in the path. |
| `limit` | integer | `200` | Rows per page, up to 500. |
| `cursor` | string |  | next_cursor from the previous page. Repeat the same filters with it. |

Returns: `categories`, `paging`

## get_budgets

List the budgets saved for a year, as entered: amount, whether monthly or yearly, and the yearly equivalent. It has no spending; use get_budget_vs_actual for that. Do not add up the rows, because a parent budget usually already covers its children.

Permission: `budgets:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `year` | integer |  | Default: this year. |
| `category_ids` | list of strings |  | Only these categories and everything under them. IDs come from get_categories. |
| `limit` | integer | `100` | Rows per page, up to 500. |
| `cursor` | string |  | next_cursor from the previous page. Repeat the same filters with it. |

Returns: `year`, `budgets`, `paging`

## get_budget_vs_actual

Compare budgets with actual spending by category. Use it for "which categories are over budget?" (status: over), "which are close to their limit?" (status: approaching) or "what is left for X?". Budgets are kept by whole month, so year_to_date runs to the end of the current month. The default is the whole current year; use this_month for monthly limits. A parent row already includes its children, so never add rows together: use totals.

Permission: `budgets:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `period` | `this_month`, `last_month`, `this_quarter`, `last_quarter`, `year_to_date`, `this_year`, `last_year` |  |  |
| `start_month` | string |  | First month, YYYY-MM, instead of a named period. |
| `end_month` | string |  | Last month, YYYY-MM. Default: start_month. |
| `category_ids` | list of strings |  | Only these categories and everything under them. IDs come from get_categories. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |
| `status` | `all`, `over`, `approaching`, `within`, `no_budget` | `all` |  |
| `approaching_percent` | number | `80` | Percent used from which a budget counts as approaching its limit. |
| `limit` | integer | `100` | Rows per page, up to 300. |
| `cursor` | string |  | next_cursor from the previous page. Repeat the same filters with it. |

Returns: `period`, `totals`, `count_by_status`, `categories`, `paging`

## get_income_summary

Total income for a period, by category, optionally compared with another period. Transfers, refunds and pending entries are not income. Default: this month.

Permission: `reports:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `period` | `this_month`, `last_month`, `this_quarter`, `last_quarter`, `year_to_date`, `this_year`, `last_year`, `custom` |  | A named period in the owner's time zone. Use custom, or just give the dates, for anything else. |
| `start_date` | string |  | First day, YYYY-MM-DD, included. |
| `end_date` | string |  | Last day, YYYY-MM-DD, included. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |
| `category_ids` | list of strings |  | Only these categories and everything under them. IDs come from get_categories. |
| `detail` | `top_level`, `category` | `top_level` | top_level groups by main category. category lists each category that entries were filed under. |
| `compare_to` | `none`, `previous_period`, `previous_year`, `custom` | `none` | previous_period: the same number of whole months, or days, just before. For year_to_date it is the same dates last year. |
| `compare_start_date` | string |  | Only with compare_to: custom. |
| `compare_end_date` | string |  | Only with compare_to: custom. |

Returns: `period`, `total`, `transaction_count`, `refunds_deducted`, `pending_not_included`, `categories`, `comparison`

## get_expense_summary

Total spending for a period, by category, optionally compared with another period. Use it for "how much did I spend?" and for comparing two months (compare_to: custom). Confirmed refunds reduce spending; transfers, card payments and pending entries are left out. Default: this month.

Permission: `reports:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `period` | `this_month`, `last_month`, `this_quarter`, `last_quarter`, `year_to_date`, `this_year`, `last_year`, `custom` |  | A named period in the owner's time zone. Use custom, or just give the dates, for anything else. |
| `start_date` | string |  | First day, YYYY-MM-DD, included. |
| `end_date` | string |  | Last day, YYYY-MM-DD, included. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |
| `category_ids` | list of strings |  | Only these categories and everything under them. IDs come from get_categories. |
| `detail` | `top_level`, `category` | `top_level` | top_level groups by main category. category lists each category that entries were filed under. |
| `compare_to` | `none`, `previous_period`, `previous_year`, `custom` | `none` | previous_period: the same number of whole months, or days, just before. For year_to_date it is the same dates last year. |
| `compare_start_date` | string |  | Only with compare_to: custom. |
| `compare_end_date` | string |  | Only with compare_to: custom. |

Returns: `period`, `total`, `transaction_count`, `refunds_deducted`, `pending_not_included`, `categories`, `comparison`

## get_cash_flow

Income against expenses over time, with net and account balance changes. Use it for "compare this year's income with expenses" or month-by-month trends. Moving money between the person's own accounts is shown under transfers and never counts as income or spending. Default: year to date by month.

Permission: `reports:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `period` | `this_month`, `last_month`, `this_quarter`, `last_quarter`, `year_to_date`, `this_year`, `last_year`, `custom` |  | A named period in the owner's time zone. Use custom, or just give the dates, for anything else. |
| `start_date` | string |  | First day, YYYY-MM-DD, included. |
| `end_date` | string |  | Last day, YYYY-MM-DD, included. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |
| `interval` | `day`, `week`, `month`, `quarter` | `month` | Weeks start on Monday. |

Returns: `period`, `income`, `expenses`, `net`, `by_interval`, `transfers`, `accounts`, `other_balance_changes`

## get_recurring_transactions

List recurring bills and income, and what is due in the coming days. Use it for "what bills are coming up?". Items already matched to a payment, or skipped, are left out of upcoming. These are expectations from saved schedules, not money that has moved.

Permission: `recurring:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `days_ahead` | integer | `30` | How many days to look ahead, counting from today. |
| `type` | `income`, `expense` |  |  |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |

Returns: `from`, `to`, `schedules`, `upcoming`, `upcoming_count`, `upcoming_expenses`, `upcoming_income`, `overdue`

## get_uncategorized_transactions

List transactions that still need a category or a second look, with the reason for each. needs_category and needs_review match Ledgerly's review page. The others have no category, a deleted category, or split lines that do not add up. Without dates it checks the whole ledger.

Permission: `transactions:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `period` | `this_month`, `last_month`, `this_quarter`, `last_quarter`, `year_to_date`, `this_year`, `last_year`, `custom` |  | A named period in the owner's time zone. Use custom, or just give the dates, for anything else. |
| `start_date` | string |  | First day, YYYY-MM-DD, included. |
| `end_date` | string |  | Last day, YYYY-MM-DD, included. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |
| `limit` | integer | `25` | Rows per page, up to 100. |
| `cursor` | string |  | next_cursor from the previous page. Repeat the same filters with it. |

Returns: `period`, `total_amount`, `count_by_reason`, `transactions`, `paging`

## get_financial_report

A complete report for a month, quarter, year or custom period: income, expenses, net, savings rate, categories, budget totals, monthly figures and account balances. Use it when someone asks for a report or overview rather than one number. For a quarter it uses the same calculation as Ledgerly's quarterly report. It does not save anything. Default: this quarter.

Permission: `reports:read`

| Argument | Type | Default | Notes |
|---|---|---|---|
| `period` | `this_month`, `last_month`, `this_quarter`, `last_quarter`, `year_to_date`, `this_year`, `last_year`, `custom` |  | A named period in the owner's time zone. Use custom, or just give the dates, for anything else. |
| `start_date` | string |  | First day, YYYY-MM-DD, included. |
| `end_date` | string |  | Last day, YYYY-MM-DD, included. |
| `quarter` | string |  | A calendar quarter, such as 2026-Q3, instead of a period. |
| `account_ids` | list of strings |  | Only these accounts. IDs come from get_accounts. |

Returns: `period`, `income`, `expenses`, `net`, `savings_rate_percent`, `transaction_count`, `average_monthly_net`, `income_by_category`, `expenses_by_category`, `by_month`, `budget`, `accounts`

## get_data_freshness

How current the records are: the latest posted transaction overall and per account, bank connection status, and how many entries are pending or need review. Check it when an answer depends on recent activity, or when a total looks low.

Permission: `reports:read`

Returns: `latest_transaction_date`, `days_since_latest`, `accounts`, `bank_connections`, `pending_count`
