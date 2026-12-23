"use client";

type GlobalErrorProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

// Root error boundary: shown when an error escapes every other boundary,
// so it must render its own <html> and <body>.
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-canvas p-4 font-sans text-ink">
        <div className="max-w-md w-full text-center space-y-6">
          <div className="space-y-2">
            <h1 className="font-serif text-[28px] font-normal text-ink">Something went wrong</h1>
            <p className="text-muted-foreground">
              An unexpected error occurred. Please try again.
            </p>
          </div>
          <button
            onClick={reset}
            className="inline-flex h-[42px] items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-sidebar-active"
          >
            Try again
          </button>
          {process.env.NODE_ENV === "development" && (
            <details className="mt-4 text-left">
              <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
                Error details
              </summary>
              <pre className="mt-2 overflow-auto rounded-md bg-divider p-3 font-mono text-xs">
                {error.message}
                {error.stack && <div className="mt-2 text-muted-foreground">{error.stack}</div>}
                {error.digest && <div className="mt-2 text-muted-foreground">Digest: {error.digest}</div>}
              </pre>
            </details>
          )}
        </div>
      </body>
    </html>
  );
}
