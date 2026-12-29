import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TerminalPage } from '../features/terminal/TerminalPage';
import { reportClientDiagnostic } from '../services/api/marketApi';

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    reportClientDiagnostic('error', 'UI_RENDER_CRASH', {
      message: error.message,
      stack: error.stack?.slice(0, 600),
      componentStack: info.componentStack?.slice(0, 500),
    });
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6 text-slate-100">
          <div className="max-w-md rounded-2xl border border-rose-500/30 bg-slate-900/90 p-6 shadow-2xl">
            <h1 className="text-base font-semibold text-rose-400">
              Произошла ошибка отрисовки терминала
            </h1>
            <p className="mt-2 font-mono text-xs text-slate-300">
              {this.state.error.message}
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Восстановить интерфейс
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-white/5"
              >
                Перезагрузить страницу
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <AppErrorBoundary>
      <TerminalPage />
    </AppErrorBoundary>
  );
}
