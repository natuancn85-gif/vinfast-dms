import { vi } from '@vin/shared';
import { Notice, Page } from '../components/ui';

export const Placeholder = ({ title }: { title: string }) => (
  <Page title={title}>
    <Notice>{vi.common.comingSoon}</Notice>
  </Page>
);

export const NotFound = () => (
  <Page title="">
    <Notice tone="warn">{vi.common.notFound}</Notice>
  </Page>
);

export const NotAllowed = () => (
  <Page title="">
    <Notice tone="warn">{vi.common.notAllowed}</Notice>
  </Page>
);
