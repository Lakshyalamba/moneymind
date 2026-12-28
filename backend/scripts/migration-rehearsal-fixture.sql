INSERT INTO "User" ("name", "email", "updatedAt") VALUES
  ('Synthetic A', 'a@fixture.invalid', '2026-12-28'),
  ('Synthetic B', 'b@fixture.invalid', '2026-12-28');

INSERT INTO "Transaction" ("userId", "amount", "type", "category", "date", "updatedAt") VALUES
  (1, 2500.15, 'income', 'Salary', '2026-11-25', '2026-12-28'),
  (1, 42.37, 'expense', 'Groceries', '2026-12-10', '2026-12-28'),
  (1, 799.99, 'expense', 'Housing', '2026-12-01', '2026-12-28'),
  (2, 1900.40, 'income', 'Salary', '2026-12-01', '2026-12-28'),
  (2, 89.21, 'expense', 'Transit', '2026-11-11', '2026-12-28');

INSERT INTO "Goal" ("userId", "title", "targetAmount", "currentAmount", "deadline", "updatedAt") VALUES
  (1, 'Emergency fund', 2000.50, 500.25, '2027-06-01', '2026-12-28'),
  (2, 'Bicycle', 749.99, 199.95, '2027-05-01', '2026-12-28');

INSERT INTO "Budget" ("userId", "category", "limit", "updatedAt") VALUES
  (1, 'Groceries', 299.90, '2026-12-28'),
  (2, 'Transit', 120.75, '2026-12-28');

INSERT INTO "RecurringTransaction"
  ("userId", "name", "amount", "type", "category", "frequency", "startDate", "nextOccurrence", "updatedAt") VALUES
  (1, 'Rent', 799.99, 'expense', 'Housing', 'monthly', '2026-11-01', '2027-01-01', '2026-12-28'),
  (2, 'Transit pass', 49.50, 'expense', 'Transit', 'monthly', '2026-12-01', '2027-01-01', '2026-12-28');

INSERT INTO "CategoryRule" ("userId", "pattern", "category", "updatedAt") VALUES
  (1, 'fixture market', 'Groceries', '2026-12-28'),
  (2, 'fixture rail', 'Transit', '2026-12-28');

INSERT INTO "Notification" ("userId", "type", "title", "message", "refId", "updatedAt") VALUES
  (1, 'budget_warning', 'Budget', 'Synthetic alert', 'fixture-1', '2026-12-28'),
  (2, 'goal', 'Progress', 'Synthetic alert', 'fixture-2', '2026-12-28');

INSERT INTO "WebhookSubscription" ("userId", "url", "secret", "events", "updatedAt") VALUES
  (1, 'https://a.invalid/webhook', 'synthetic-1', ARRAY['transaction.created'], '2026-12-28'),
  (2, 'https://b.invalid/webhook', 'synthetic-2', ARRAY['budget.exceeded'], '2026-12-28');
