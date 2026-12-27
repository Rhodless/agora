import type { Metadata } from 'next';
import { Problems } from '@/components/problems/problems';

export const metadata: Metadata = { title: 'Problèmes' };

export default function ProblemsPage() {
  // Sans Suspense : la barre latérale lit les mêmes données, et une frontière hydratée après leur arrivée ne correspondrait plus au HTML du serveur.
  return <Problems />;
}
