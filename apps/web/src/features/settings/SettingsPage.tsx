/** Settings detail pane: routes /settings/:section to the matching page. */
import { useParams } from 'react-router-dom';
import { useApp } from '../../lib/store';
import { EmptyState, Spinner } from '../../components/ui';
import { AccountSettings, ProfileSettings, SecuritySettings } from './AccountSettings';
import { PrivacySettings } from './PrivacySettings';
import { BackupSettings, DeviceSettings } from './DeviceSettings';
import { AboutSettings, AccessibilitySettings, ChatSettings, NotificationSettingsPage, StorageSettings } from './GeneralSettings';
import { BroadcastSettings, ContactsSettings, GuardianSettings, HelpSettings, InboxSettings, StarredSettings } from './MoreSettings';

const PAGES: Record<string, () => React.ReactElement> = {
  profile: ProfileSettings,
  account: AccountSettings,
  security: SecuritySettings,
  privacy: PrivacySettings,
  chats: ChatSettings,
  notifications: NotificationSettingsPage,
  storage: StorageSettings,
  backups: BackupSettings,
  devices: DeviceSettings,
  starred: StarredSettings,
  broadcasts: BroadcastSettings,
  contacts: ContactsSettings,
  inbox: InboxSettings,
  accessibility: AccessibilitySettings,
  guardian: GuardianSettings,
  help: HelpSettings,
  about: AboutSettings,
};

export default function SettingsPage() {
  const { section = '' } = useParams();
  const me = useApp((s) => s.me);
  if (!me)
    return (
      <div className="center" style={{ flex: 1 }}>
        <Spinner />
      </div>
    );
  const Comp = PAGES[section];
  if (!Comp) return <EmptyState title="Seite nicht gefunden" text="Diese Einstellung gibt es nicht." />;
  return (
    <div className="col" style={{ flex: 1, minHeight: 0, gap: 0, height: '100%' }}>
      <Comp />
    </div>
  );
}
