import RatesCard from '../components/RatesCard.jsx';
import { PageHeader } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';

export default function SettingsPage() {
  const { user } = useAuth();

  return (
    <>
      <PageHeader title="Settings" subtitle={user.campusName} />
      <RatesCard canEdit className="max-w-3xl" />
    </>
  );
}
