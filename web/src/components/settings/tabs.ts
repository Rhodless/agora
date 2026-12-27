import {
  BuildingsIcon,
  ChatsIcon,
  CpuIcon,
  KanbanIcon,
  KeyIcon,
  RobotIcon,
  UserCircleIcon,
  UsersIcon,
} from '@phosphor-icons/react';
import { McpIcon } from '@/components/ui/display';

/** Pages of the settings, in the order of their menu. The palette finds them too. */
export const GROUPS = [
  {
    id: 'you',
    tabs: [
      { id: 'account', Icon: UserCircleIcon },
      { id: 'mcp', Icon: McpIcon },
    ],
  },
  {
    id: 'workspace',
    tabs: [
      { id: 'workspace', Icon: BuildingsIcon },
      { id: 'labels', Icon: KanbanIcon },
      { id: 'members', Icon: UsersIcon },
      { id: 'sign-in', Icon: KeyIcon },
      { id: 'models', Icon: CpuIcon },
      { id: 'agents', Icon: RobotIcon },
      { id: 'debates', Icon: ChatsIcon },
    ],
  },
] as const;
