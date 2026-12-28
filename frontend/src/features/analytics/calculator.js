export const expressionLimit = 128;
const nestingLimit = 16;
const magnitudeLimit = 1_000_000_000_000;
const formatter = new Intl.NumberFormat('en-US', {
  useGrouping: false, maximumFractionDigits: 10
});

function bounded(value) {
  if (!Number.isFinite(value) || Math.abs(value) > magnitudeLimit) {
    throw new RangeError('Calculator result is out of range');
  }
  return value;
}

export function evaluateCalculator(input) {
  if (typeof input !== 'string' || !input.length || input.length > expressionLimit ||
      /[^0-9.+\-*/%()×÷ \t]/u.test(input)) {
    throw new SyntaxError('Invalid calculator expression');
  }
  const expression = input.replace(/[ \t]/g, ' ')
    .replace(/×/g, '*').replace(/÷/g, '/');
  const number = /(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)/y;
  let index = 0;

  function next() {
    while (expression[index] === ' ') index++;
    return expression[index];
  }

  function operand(depth) {
    const char = next();
    if (depth > nestingLimit) throw new RangeError('Calculator nesting limit');
    if (char === '-') {
      index++;
      return bounded(-operand(depth + 1));
    }
    if (char === '(') {
      index++;
      const value = sum(depth + 1);
      if (next() !== ')') throw new SyntaxError('Unmatched parenthesis');
      index++;
      return value;
    }
    number.lastIndex = index;
    const token = number.exec(expression);
    if (!token) throw new SyntaxError('Expected a decimal or parenthesis');
    index = number.lastIndex;
    return bounded(Number(token[0]));
  }

  function product(depth) {
    let value = operand(depth);
    while (['*', '/', '%'].includes(next())) {
      const operator = expression[index++];
      const right = operand(depth);
      if (operator !== '*' && right === 0) throw new RangeError('Division by zero');
      if (operator === '*') value = bounded(value * right);
      else if (operator === '/') value = bounded(value / right);
      else value = bounded(value % right);
    }
    return value;
  }

  function sum(depth) {
    let value = product(depth);
    while (['+', '-'].includes(next())) {
      const operator = expression[index++];
      const right = product(depth);
      value = bounded(operator === '+' ? value + right : value - right);
    }
    return value;
  }

  const value = sum(0);
  if (next() !== undefined) throw new SyntaxError('Unexpected calculator input');
  return value;
}

export function applyCalculatorKey(display, key) {
  if (key === 'C') return '';
  if (key === 'Backspace') return display === 'Error' ? '' : display.slice(0, -1);
  if (key === '=') {
    try {
      const value = evaluateCalculator(display);
      return formatter.format(Math.abs(value) < 5e-11 ? 0 : value);
    } catch {
      return 'Error';
    }
  }

  const expression = display === 'Error' ? '' : display;
  if (key === '±') {
    const tail = /[0-9.]+$/.exec(expression);
    if (!tail) return expression.length < expressionLimit && (!expression || /[+*/%×÷(]$/.test(expression))
      ? expression + '-' : expression;
    const start = tail.index;
    const prefix = expression.slice(0, start);
    if (prefix.endsWith('-') && (prefix.length === 1 || /[+\-*/%×÷(]-$/.test(prefix))) {
      return prefix.slice(0, -1) + tail[0];
    }
    return expression.length < expressionLimit ? prefix + '-' + tail[0] : expression;
  }
  return /^[0-9.+\-*/%()×÷]$/.test(key) && expression.length < expressionLimit
    ? expression + key : display;
}

export function calculatorKeyboardKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return null;
  if (event.key === 'Enter' || event.key === '=') return '=';
  if (event.key === 'Escape') return 'C';
  if (event.key === 'Backspace' || /^[0-9.+\-*/%()]$/.test(event.key)) return event.key;
  return null;
}
