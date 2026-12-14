import './env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepperHtml } from '../../webapp/src/ui/stepper.js';

test('a stepper is a number input between a minus and a plus button', () => {
    const html = stepperHtml({ ariaLabel: 'The "copies"', min: 0, max: 99, value: 5, attrs: 'data-copies' });
    assert.match(html, /data-step="down"[^>]*>−<\/button>/);
    assert.match(html, /data-step="up"[^>]*>\+<\/button>/);
    assert.match(
        html,
        /<input type="number" inputmode="numeric" min="0" max="99" step="1" value="5" aria-label="The &quot;copies&quot;" data-copies \/>/,
    );
    assert.ok(
        html.indexOf('data-step="down"') < html.indexOf('<input') &&
            html.indexOf('<input') < html.indexOf('data-step="up"'),
    );
});

test('a stepper without a start value leaves the input empty', () => {
    assert.doesNotMatch(stepperHtml({ ariaLabel: 'x', min: 0, max: 9 }), /value=/);
});
