/**
 * A number field with a minus and a plus button (`stepperHtml`), for the fields a phone's keyboard makes tedious to change
 * a little: a phone has no spin buttons, so "one more" would mean typing the whole number again. The buttons show on touch
 * screens only (`stepper.css`); with a mouse the field looks as it always did and its arrow keys and spin buttons do the job.
 * The page puts the markup in and calls `wireSteppers(root)` once it is in the DOM; a button steps the input by its `step`
 * within `min` / `max` and fires the input's `change` event, so the page listens to the input as it would to a typed
 * number. A button greys out at the bound it can't pass (`syncStepper`). The field must not sit inside a `<label>` (a label would hand a tap on its text to the minus button): its
 * `ariaLabel` names it instead.
 */
import { escapeAttr } from './html.js';
import { t } from './i18n.js';

/**
 * The field and its buttons. `ariaLabel` is the field's name (markup-safe text), `min` / `max` its bounds, `value` its
 * start value (leave it out to set it later), `attrs` more attributes for the input (e.g. `data-copies`).
 */
function stepperHtml({ ariaLabel, min, max, value, attrs = '' }) {
    const start = value === undefined ? '' : ` value="${value}"`;
    return `<div class="stepper">
        <button type="button" class="stepper__button" data-step="down" aria-label="${escapeAttr(t('common.decrease'))}">−</button>
        <input type="number" inputmode="numeric" min="${min}" max="${max}" step="1"${start} aria-label="${escapeAttr(ariaLabel)}"${attrs ? ` ${attrs}` : ''} />
        <button type="button" class="stepper__button" data-step="up" aria-label="${escapeAttr(t('common.increase'))}">+</button>
    </div>`;
}

/**
 * Greys out the minus button at the lowest value and the plus button at the highest (a typed number beyond a bound counts
 * as at it, before the page clamps it). A page that sets `input.value` itself calls this afterwards: that fires no event.
 */
function syncStepper(input) {
    const stepper = input.closest('.stepper');
    const value = Number(input.value);
    stepper.querySelector('[data-step="down"]').disabled = value <= Number(input.min);
    stepper.querySelector('[data-step="up"]').disabled = value >= Number(input.max);
}

/** Makes the buttons of every stepper under `root` work. */
function wireSteppers(root) {
    root.querySelectorAll('.stepper').forEach((stepper) => {
        const input = stepper.querySelector('input');
        stepper.querySelectorAll('[data-step]').forEach((button) => {
            button.addEventListener('click', () => {
                if (button.dataset.step === 'up') {
                    input.stepUp();
                } else {
                    input.stepDown();
                }
                input.dispatchEvent(new Event('change', { bubbles: true }));
            });
        });
        input.addEventListener('input', () => syncStepper(input));
        input.addEventListener('change', () => syncStepper(input));
        syncStepper(input);
    });
}

export { stepperHtml, syncStepper, wireSteppers };
