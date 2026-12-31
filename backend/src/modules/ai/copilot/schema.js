// The small, shared schema vocabulary is also published in OpenAPI.
export const string = (maxLength, extra = {}) => ({ type: 'string', minLength: 1, maxLength, ...extra });
export const integer = (maximum, minimum = 0) => ({ type: 'integer', minimum, maximum });
export const choice = (...values) => ({ type: 'string', enum: values });
export const array = (items, maxItems) => ({ type: 'array', items, maxItems });
export const object = (properties, optional = []) => ({
  type: 'object', properties, required: Object.keys(properties).filter(key => !optional.includes(key)), additionalProperties: false
});

export function matches(schema, value) {
  switch (schema.type) {
    case 'object': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
      return schema.required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key =>
        Object.hasOwn(schema.properties, key) && matches(schema.properties[key], value[key]));
    }
    case 'array':
      return Array.isArray(value) && value.length <= schema.maxItems && value.every(item => matches(schema.items, item));
    case 'string':
      return typeof value === 'string' && (!schema.enum || schema.enum.includes(value)) &&
        (schema.minLength === undefined || value.length >= schema.minLength) &&
        (schema.maxLength === undefined || value.length <= schema.maxLength) &&
        (!schema.pattern || new RegExp(schema.pattern, 'u').test(value));
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return Number.isSafeInteger(value) && value >= schema.minimum && value <= schema.maximum;
    default:
      return false;
  }
}

export class CopilotError extends Error {
  constructor(code, { retryable = false } = {}) {
    super(code);
    this.code = code;
    this.retryable = retryable;
  }
}
