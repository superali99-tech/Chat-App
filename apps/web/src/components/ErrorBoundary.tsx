/**
 * Catches a crash in one part of the app: instead of a blank screen, that part shows a short note with
 * "Erneut versuchen" while the rest keeps working. It recovers by itself when the person goes elsewhere.
 * Also covers a screen that cannot load (e.g. after an update of the web app).
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';

interface Props {
  children: ReactNode;
  /** a change (e.g. the path) clears the error */
  resetKey?: string;
  /** full: the whole app crashed, fill the screen; overlay: a layer above the app (call screen, sheets) */
  variant?: 'pane' | 'full' | 'overlay';
}

export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[verda] a screen crashed:', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const loadFailed = /dynamically imported module|Loading chunk|Importing a module script failed/i.test(this.state.error.message);
    if (this.props.variant === 'overlay')
      return (
        <div className="crash floating" role="alert">
          <TriangleAlert size={18} />
          <span>Hier ist etwas schiefgelaufen.</span>
          <button className="btn small" onClick={() => this.setState({ error: null })}>
            Erneut versuchen
          </button>
        </div>
      );
    return (
      <div className={`crash${this.props.variant === 'full' ? ' full' : ''}`} role="alert">
        <span className="orb">
          <TriangleAlert size={26} />
        </span>
        <h2>{loadFailed ? 'Diese Seite konnte nicht geladen werden' : 'Hier ist etwas schiefgelaufen'}</h2>
        <p>{loadFailed ? 'Vermutlich gibt es eine neue Version. Lade die App neu – deine Chats bleiben erhalten.' : 'Deine Chats und Daten sind sicher. Versuch es noch einmal; hilft das nicht, lade die App neu.'}</p>
        <div className="actions">
          {!loadFailed && (
            <button className="btn" onClick={() => this.setState({ error: null })}>
              <RefreshCw size={16} /> Erneut versuchen
            </button>
          )}
          <button className={`btn${loadFailed ? '' : ' secondary'}`} onClick={() => location.reload()}>
            App neu laden
          </button>
        </div>
      </div>
    );
  }
}
