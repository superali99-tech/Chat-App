import { lazy, Suspense, type ComponentType } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Spinner } from '../../components/ui';
import { useT } from '../../i18n';
import { SECTIONS } from './SettingsTab';
import ProfileSection from './sections/Profile';
import AccountSection from './sections/Account';
import PrivacySection from './sections/Privacy';
import SecuritySection from './sections/Security';
import { AccessibilitySection, AiSection, ChatsSection, DesignSection, LanguageSection, NotificationsSection, StorageSection } from './sections/General';
import { BroadcastsSection, ContactsSection, StarredSection } from './sections/Lists';
import { FamilySection, HelpSection, InboxSection } from './sections/Help';
import { MyOrders as OrdersSection } from '../business/shop';
import { UpdatesSection } from './sections/Updates';
import { PlusSection, SubscriptionsSection } from '../plus/Plus';

const DevicesSection = lazy(() => import('./sections/Devices'));
const BackupsSection = lazy(() => import('./sections/Backups'));

const PAGES: Record<string, ComponentType> = {
  profile: ProfileSection,
  account: AccountSection,
  privacy: PrivacySection,
  security: SecuritySection,
  ai: AiSection,
  chats: ChatsSection,
  design: DesignSection,
  language: LanguageSection,
  notifications: NotificationsSection,
  storage: StorageSection,
  backups: BackupsSection,
  devices: DevicesSection,
  accessibility: AccessibilitySection,
  orders: OrdersSection,
  starred: StarredSection,
  broadcasts: BroadcastsSection,
  contacts: ContactsSection,
  family: FamilySection,
  inbox: InboxSection,
  help: HelpSection,
  subscriptions: SubscriptionsSection,
  plus: PlusSection,
  updates: UpdatesSection,
};

export default function SettingsPage() {
  const t = useT();
  const nav = useNavigate();
  const { section = '' } = useParams();
  const Page = PAGES[section];
  const title = section === 'profile' ? 'Profil' : section === 'plus' ? 'Verda Plus' : SECTIONS.find((s) => s.key === section)?.title ?? 'Einstellungen';
  // Verda Plus opens from many places (stickers, colours, Abos): back returns there
  const back = () => (section === 'plus' && (window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav('/settings'));
  return (
    <div className="settings-main">
      <div className="pane-header">
        <button className="icon-btn back-btn" onClick={back} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <h2>{t(title)}</h2>
      </div>
      <div className="pane-body scroll">
        <Suspense
          fallback={
            <div className="center" style={{ padding: 40 }}>
              <Spinner late />
            </div>
          }
        >
          {Page ? <Page /> : <p className="muted center" style={{ padding: 30 }}>Diese Einstellung gibt es nicht.</p>}
        </Suspense>
      </div>
    </div>
  );
}
