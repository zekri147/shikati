import { mountPage } from '@/lib/page';
import { watchVersion } from '@/lib/version';
import { AppPage } from '@/pages/app';
mountPage(<AppPage />);
watchVersion();
