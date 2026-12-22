import {
  Link,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { buttonClass } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { ErrorState } from "@/components/ui/states";

export function ErrorPage({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <Panel className="mx-auto mt-6 max-w-xl">
      <ErrorState
        headingLevel={1}
        title="Something broke on this page"
        onRetry={() => {
          reset();
          void router.invalidate();
        }}
        actions={
          <Link to="/" className={buttonClass()}>
            Go to Overview
          </Link>
        }
      >
        Your data is safe: showing a page changes nothing. Try again, and if it
        keeps happening the details below will help.
      </ErrorState>
      <details className="border-t border-line px-6 py-3 text-small text-ink-3">
        <summary className="min-h-8 rounded-tag">Details</summary>
        <pre className="mt-2 overflow-auto font-mono whitespace-pre-wrap">
          {error instanceof Error ? error.message : String(error)}
        </pre>
      </details>
    </Panel>
  );
}
