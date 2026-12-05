import { Link } from '@tanstack/react-router';
import { ApiFailure, type Invoice } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import type { useApprove } from '../pages/HomePage.tsx';
import { Button, ConfirmDialog, ErrorNote, useToast } from './ui.tsx';

/** Refusals fixed in Settings: the error gets a link there. */
const SETUP_CODES = new Set(['google_not_connected', 'profile_incomplete', 'no_recipient', 'no_payment_account']);

export function ApproveDialog({ invoice: i, approve }: { invoice: Invoice; approve: ReturnType<typeof useApprove> }) {
  const toast = useToast();
  const { open, setOpen, mutation, recipient, ccSelf, me } = approve;
  const number = i.number ?? i.provisionalNumber;
  const code = mutation.error instanceof ApiFailure ? mutation.error.code : null;
  const send = (opts: { confirmResend?: boolean } = {}) =>
    mutation.mutate(opts, {
      onSuccess: (sent) => {
        setOpen(false);
        toast(`Invoice ${sent.number} sent to ${recipient}`);
      },
    });
  return (
    <ConfirmDialog
      open={open}
      title={`Approve invoice ${number}?`}
      confirmLabel="Approve & send"
      busy={mutation.isPending}
      onClose={() => {
        setOpen(false);
        mutation.reset();
      }}
      onConfirm={() => send()}
    >
      {recipient ? (
        <div className="space-y-2">
          <p>
            <strong className="text-ink">{money(i.total, i.currency)}</strong>
            {i.rate && (
              <>
                {' '}
                = <strong className="text-ink">{money(i.eurTotal, 'EUR')}</strong>
              </>
            )}{' '}
            to {i.client.name}.
          </p>
          <p>
            It gets its final number, is saved to Drive and emailed to <strong className="text-ink">{recipient}</strong>
            {ccSelf && me ? <> (cc {me})</> : null}. After that it can't be changed.
          </p>
          {code === 'stale' ? (
            <ErrorNote
              error={
                new Error('This invoice changed since you loaded it. The figures above are now current — check them and approve again.')
              }
            />
          ) : code === 'mail_outcome_unknown' ? (
            <div role="alert" className="space-y-2 rounded-lg border border-draft-line bg-draft-bg px-3 py-2 text-sm text-draft-fg">
              <p>{mutation.error!.message}</p>
              <Button variant="danger" onClick={() => send({ confirmResend: true })} busy={mutation.isPending}>
                It's not in Sent — resend
              </Button>
            </div>
          ) : (
            mutation.error && (
              <>
                <ErrorNote error={mutation.error} />
                {code && SETUP_CODES.has(code) && (
                  <Link to="/settings" className="text-sm font-medium underline">
                    Open Settings
                  </Link>
                )}
              </>
            )
          )}
        </div>
      ) : (
        <ErrorNote error={new Error("Set your accountant's email in Settings first.")} />
      )}
    </ConfirmDialog>
  );
}
