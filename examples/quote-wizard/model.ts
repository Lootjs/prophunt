// The model: what the wizard SHOULD do, as an XState v5 machine. It is the spec, not the implementation.
// Data is abstracted to "valid / invalid" events; inputs.ts maps them to concrete strings.
import { setup, assign, and } from 'xstate';

export const MAX_ATTEMPTS = 3;

export type ModelEvent =
  | { type: 'VIN_VALID' } | { type: 'VIN_INVALID' }
  | { type: 'BIRTH_VALID' } | { type: 'BIRTH_INVALID' }
  | { type: 'CONTACTS_VALID' } | { type: 'CONTACTS_INVALID' }
  | { type: 'NEXT' } | { type: 'BACK' }
  | { type: 'EDIT_CAR' }
  | { type: 'SUBMIT' } | { type: 'SERVER_OK' } | { type: 'SERVER_FAIL' } | { type: 'RETRY' };

export const wizardModel = setup({
  types: {
    context: {} as { vinOk: boolean; birthOk: boolean; contactsOk: boolean; editing: boolean; attempts: number },
    events: {} as ModelEvent,
  },
  guards: {
    vinOk: ({ context }) => context.vinOk,
    birthOk: ({ context }) => context.birthOk,
    contactsOk: ({ context }) => context.contactsOk,
    editing: ({ context }) => context.editing,
    canRetry: ({ context }) => context.attempts < MAX_ATTEMPTS,
  },
  actions: {
    finishEdit: assign({ editing: false }),
    countAttempt: assign({ attempts: ({ context }) => context.attempts + 1 }),
  },
}).createMachine({
  id: 'quoteWizard',
  initial: 'car',
  context: { vinOk: false, birthOk: false, contactsOk: false, editing: false, attempts: 0 },
  states: {
    car: {
      on: {
        VIN_VALID: { actions: assign({ vinOk: true }) },
        VIN_INVALID: { actions: assign({ vinOk: false }) },
        // "next" moves on only when the step is valid; when editing from review it returns to review.
        NEXT: [
          { guard: and(['vinOk', 'editing']), target: 'review', actions: 'finishEdit' },
          { guard: 'vinOk', target: 'driver' },
        ],
      },
    },
    driver: {
      on: {
        BIRTH_VALID: { actions: assign({ birthOk: true }) },
        BIRTH_INVALID: { actions: assign({ birthOk: false }) },
        NEXT: { guard: 'birthOk', target: 'contacts' },
        BACK: 'car',
      },
    },
    contacts: {
      on: {
        CONTACTS_VALID: { actions: assign({ contactsOk: true }) },
        CONTACTS_INVALID: { actions: assign({ contactsOk: false }) },
        NEXT: { guard: 'contactsOk', target: 'review' },
        BACK: 'driver',
      },
    },
    review: {
      on: {
        BACK: 'contacts',
        EDIT_CAR: { target: 'car', actions: assign({ editing: true }) },
        SUBMIT: { target: 'submitting', actions: 'countAttempt' },
      },
    },
    submitting: { on: { SERVER_OK: 'done', SERVER_FAIL: 'failed' } },
    failed: {
      on: {
        // After MAX_ATTEMPTS submits in total the quote is blocked.
        RETRY: [{ guard: 'canRetry', target: 'submitting', actions: 'countAttempt' }, { target: 'blocked' }],
      },
    },
    done: { type: 'final' },
    blocked: { type: 'final' },
  },
});
