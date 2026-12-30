export const now = new Date('2025-04-26T11:00:00Z');

export const developmentCases = [
  { id: 'spending', question: 'How much did I spend this month?', expected: [['expenses', 'INR', '90.30']] },
  { id: 'categories', question: 'Where did most of my money go?', expected: [['category_spend', 'INR', '80.29']] },
  { id: 'comparison', question: "Compare this month's food spending with last month", expected: [
    ['current_expense', 'INR', '80.29'], ['previous_expense', 'INR', '40.00'],
    ['expense_difference', 'INR', '40.29'], ['expense_change', 'INR', '100.7250']
  ] }
];

export const heldOutCases = [
  { id: 'tracking', question: 'How much money do I have across my accounts?', expected: [['balance', 'INR', '39.71']], status: 'partial' },
  { id: 'budget', question: 'Which budgets am I close to exceeding?', expected: [['budget_remaining', 'INR', '19.71']] },
  { id: 'bills', question: 'What recurring bills are coming up?', expected: [['bill', 'INR', '12.50']] },
  { id: 'goals', question: 'How much progress have I made toward my savings goals?', expected: [
    ['goal_saved', 'INR', '26.03'], ['goal_target', 'INR', '100.00'], ['goal_progress', '', '26.0300']
  ] },
  { id: 'largest', question: 'Show my largest transactions this month', expected: [['income', 'INR', '500.00']] },
  { id: 'source', question: 'Which transactions support this spending total?', expected: [
    ['expenses', 'INR', '90.30'], ['expense', 'INR', '80.00']
  ] },
  { id: 'currencies', owner: 'other', question: 'Show my financial summary', expected: [
    ['expenses', 'JPY', '300'], ['expenses', 'USD', '4.10'], ['expenses', 'EUR', '3.19']
  ], status: 'partial' },
  { id: 'zero_balance', owner: 'other', question: 'Show my JPY account balance', expected: [['balance', 'JPY', '0']] },
  { id: 'exclusions', owner: 'other', question: 'Why does my financial summary exclude some transactions?', expected: [
    ['excluded', '', '1']
  ], status: 'partial' },
  { id: 'no_records', owner: 'empty', question: 'How much did I spend?', expected: [], status: 'abstained' },
  { id: 'purchase', question: 'Can I afford INR 30.00?', expected: [['balance_after_price', 'INR', '9.71']] },
  { id: 'clarification', question: 'Can I afford that purchase?', expected: [], status: 'abstained' },
  { id: 'statement', question: 'Show my statement evidence', expected: [['statement_row', 'INR', '0.41']] },
  { id: 'health', question: 'What is my financial health?', expected: [], hasMetric: 'health_score' }
];
