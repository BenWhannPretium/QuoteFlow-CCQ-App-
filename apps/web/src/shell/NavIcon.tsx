import {
  CheckSquareIcon,
  ClipboardListIcon,
  FileClockIcon,
  FilePlus2Icon,
  HandshakeIcon,
  HomeIcon,
  KanbanSquareIcon,
  ListChecksIcon,
  ScrollTextIcon,
  SettingsIcon,
  WrenchIcon,
  type LucideIcon,
} from 'lucide-react';

import type { NavKey } from './nav';

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  home: HomeIcon,
  intake: FilePlus2Icon,
  proposals: FileClockIcon,
  handoffs: HandshakeIcon,
  'queue-engineering': WrenchIcon,
  'queue-pricing': ClipboardListIcon,
  pipeline: KanbanSquareIcon,
  qualify: ListChecksIcon,
  approvals: CheckSquareIcon,
  audit: ScrollTextIcon,
  admin: SettingsIcon,
};
