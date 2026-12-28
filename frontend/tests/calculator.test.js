import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCalculatorKey, calculatorKeyboardKey, evaluateCalculator, expressionLimit }
  from '../src/features/analytics/calculator.js';

test('arithmetic follows decimal, unary minus, parentheses and left-associative precedence', () => {
  for (const [input, output] of [
    ['2+3×4', 14], ['(2+3)×4', 20], ['-2.5 + .5', -2], ['6÷-2', -3], ['8/4/2', 1],
    ['2-3-4', -5], ['2--4', 6], ['4%3', 1], ['1.+2.5', 3.5], ['-(-2)', 2]
  ]) assert.equal(evaluateCalculator(input), output);
});

test('only arithmetic is accepted and no expression is executed', () => {
  for (const input of [
    '', '.', '2+', '(2', '2)', '2(3)', '2 3', '2..4', '2**3', '+2', '1e5', 'NaN', 'Infinity',
    'alert(1)', 'constructor.constructor("return 1")()', '1;1', 'globalThis.__calculatorExecuted = true'
  ]) assert.throws(() => evaluateCalculator(input), SyntaxError, input);
  assert.equal(globalThis.__calculatorExecuted, undefined);
});

test('calculator bounds expression size, nesting, intermediate magnitude, and zero division', () => {
  assert.throws(() => evaluateCalculator('1'.repeat(expressionLimit + 1)), SyntaxError);
  assert.throws(() => evaluateCalculator('('.repeat(17) + '1' + ')'.repeat(17)), RangeError);
  assert.throws(() => evaluateCalculator('-'.repeat(17) + '1'), RangeError);
  for (const input of ['1/0', '2%(-0)', '1000000000001', '1000000000000*2/2']) {
    assert.throws(() => evaluateCalculator(input), RangeError);
  }
});

test('display and keyboard retain bounded arithmetic controls without executable input', () => {
  assert.equal(applyCalculatorKey('0.1+0.2', '='), '0.3');
  assert.equal(applyCalculatorKey('1/0', '='), 'Error');
  assert.equal(applyCalculatorKey('Error', '7'), '7');
  assert.equal(applyCalculatorKey('11', 'Backspace'), '1');
  assert.equal(applyCalculatorKey('11', 'C'), '');
  assert.equal(applyCalculatorKey('2+3', '±'), '2+-3');
  assert.equal(applyCalculatorKey('2+-3', '±'), '2+3');
  assert.equal(applyCalculatorKey('1'.repeat(expressionLimit), '2'), '1'.repeat(expressionLimit));
  assert.equal(calculatorKeyboardKey({ key: 'Enter' }), '=');
  assert.equal(calculatorKeyboardKey({ key: 'Escape' }), 'C');
  assert.equal(calculatorKeyboardKey({ key: '(' }), '(');
  assert.equal(calculatorKeyboardKey({ key: 'v', ctrlKey: true }), null);
});
