export const transactionCurrencies = ['INR', 'USD', 'EUR', 'JPY'];

export function formatTransactionMoney(amount, currency) {
  return currency ? `${currency} ${amount}` : `${amount} (currency unconfirmed)`;
}
