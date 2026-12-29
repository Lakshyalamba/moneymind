export class FinancialError extends Error {
  constructor(message, { field, code = 'INVALID_TRANSACTION', status = 400, reporting } = {}) {
    super(message);
    this.field = field;
    this.code = code;
    this.status = status;
    this.reporting = reporting;
  }
}
