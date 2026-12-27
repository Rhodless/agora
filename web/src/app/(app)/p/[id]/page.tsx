import type { Metadata } from 'next';
import { ProblemView } from '@/components/problem/view';
import { currentUser } from '@/lib/server/auth';
import { getProblem } from '@/lib/server/store';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // Le titre d'un problème ne sort pas sans session, même dans l'onglet.
  if (!(await currentUser())) return {};
  const problem = getProblem((await params).id);
  return { title: problem ? problem.title || 'Sans titre' : 'Problème introuvable' };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  // La clé repart d'un état neuf d'un problème à l'autre : éditeur, brouillons, formulaires.
  return <ProblemView key={id} id={id} />;
}
