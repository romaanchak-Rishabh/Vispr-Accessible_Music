import { Component } from 'react';
import type { ErrorInfo, JSX, ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Shown above the recovery actions; lets callers scope the message (e.g. DJ mode). */
  title?: string;
  message?: string;
  /** Optional extra action rendered next to the built-in recovery buttons. */
  extraAction?: ReactNode;
  fallback?: (reset: () => void, error: Error) => ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches render, lazy-chunk and effect errors so a failure can never leave the
 * app as a blank page. Offers a real reload plus an in-place retry.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error ?? 'Unknown error')) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep diagnostics in the console for bug reports without exposing anything to the UI.
    console.error('[vispr] startup/render error:', error, info.componentStack);
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  private reload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    if (this.props.fallback) {
      return this.props.fallback(this.reset, error);
    }

    const title = this.props.title ?? "Vispr couldn't start";
    const message =
      this.props.message ??
      'Something went wrong while opening the app. Your library on this device is safe. Reload to try again.';

    return (
      <div
        role="alert"
        style={{
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 14,
          padding: 28,
          textAlign: 'center',
          background: 'var(--bg-grouped, #000)',
          color: 'var(--label, #fff)',
        }}
      >
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{title}</h1>
        <p style={{ maxWidth: 420, margin: 0, fontSize: 15, lineHeight: 1.5, color: 'var(--label-secondary, #98989f)' }}>
          {message}
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 6 }}>
          <button type="button" className="ds-btn ds-btn-primary" onClick={this.reload}>
            Reload Vispr
          </button>
          <button type="button" className="ds-btn ds-btn-glass" onClick={this.reset}>
            Try again
          </button>
          {this.props.extraAction}
        </div>
      </div>
    );
  }
}

export function StartupErrorScreen(): JSX.Element {
  return (
    <div
      role="alert"
      style={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        padding: 28,
        textAlign: 'center',
        background: '#000',
        color: '#fff',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Vispr couldn&apos;t start</h1>
      <p style={{ maxWidth: 420, margin: 0, fontSize: 15, lineHeight: 1.5, color: '#98989f' }}>
        The app failed to initialise. Reload to try again.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          padding: '10px 18px',
          borderRadius: 12,
          border: 'none',
          background: '#fa233b',
          color: '#fff',
          fontWeight: 600,
          fontSize: 15,
        }}
      >
        Reload Vispr
      </button>
    </div>
  );
}
