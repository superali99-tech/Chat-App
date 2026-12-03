import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
  /** name of the area for the message ("Chat", "Einstellungen" …) */
  area?: string;
  /** change it (e.g. the route) to try rendering the children again */
  resetKey?: unknown;
  /** full-screen variant for the app root */
  full?: boolean;
}

/**
 * Catches render errors of one area so that a single broken screen never blanks the whole app.
 * Nothing is sent anywhere: the error is only logged to the local console.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null; key: unknown }> {
  state = { error: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: { error: Error | null; key: unknown }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.area ?? 'app'}] render error`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const isChunk = /dynamically imported module|Failed to fetch|Importing a module script failed|ChunkLoadError/i.test(error.message);
    return (
      <div className={`error-screen${this.props.full ? ' full' : ''}`} role="alert">
        <AlertTriangle size={40} />
        <h2>{isChunk ? 'Neue Version verfügbar' : `${this.props.area ?? 'Dieser Bereich'} konnte nicht angezeigt werden`}</h2>
        <p className="muted">
          {isChunk
            ? 'Teile der App wurden aktualisiert. Lade die App neu, um weiterzumachen.'
            : 'Ein unerwarteter Fehler ist aufgetreten. Deine Nachrichten und Schlüssel sind davon nicht betroffen.'}
        </p>
        <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
          {!isChunk && (
            <button className="btn secondary" onClick={() => this.setState({ error: null })}>
              Erneut versuchen
            </button>
          )}
          <button className="btn" onClick={() => location.reload()}>
            <RefreshCw size={16} /> Neu laden
          </button>
        </div>
        {!isChunk && <code className="tiny muted error-detail">{error.message.slice(0, 300)}</code>}
      </div>
    );
  }
}
