import { Root } from '@/components/root';

// One page for every address: the server returns it for any path and the browser picks the view.
export const generateStaticParams = () => [{ path: [] }];
export const dynamicParams = false;

export default function Page() {
  return <Root />;
}
