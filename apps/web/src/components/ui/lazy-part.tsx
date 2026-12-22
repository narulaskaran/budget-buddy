import {
  Component,
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type JSX,
  type ReactNode,
} from "react";

class Catch extends Component<
  { children: ReactNode; fallback: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

interface Handling {
  loading?: ReactNode;
  /** Shown in place of a part that did not arrive; `retry` asks again. */
  failed?: (retry: () => void) => ReactNode;
  /** For a part with no place of its own, such as an overlay. */
  onFail?: () => void;
}

/**
 * A part of the page that loads when first needed. A preload that fails is
 * quiet; a part that cannot load says so where it was asked for and can be
 * asked for again, without taking the page down.
 */
export function lazyPart<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  // React remembers a failed load for good, so each failure starts a new one.
  let Lazy = lazy(load);
  return {
    preload: () => void load().catch(() => {}),
    Part({ loading, failed, onFail, ...props }: Props & Handling) {
      const [attempt, setAttempt] = useState(0);
      return (
        <Catch
          key={attempt}
          onError={() => {
            Lazy = lazy(load);
            onFail?.();
          }}
          fallback={failed?.(() => setAttempt((n) => n + 1)) ?? null}
        >
          <Suspense fallback={loading ?? null}>
            <Lazy {...(props as unknown as Props & JSX.IntrinsicAttributes)} />
          </Suspense>
        </Catch>
      );
    },
  };
}
