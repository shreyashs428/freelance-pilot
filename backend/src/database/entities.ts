import { AgentMemory } from '../ai/agent-memory.entity';
import { ChatMessage } from '../ai/chat-message.entity';
import { Conversation } from '../ai/conversation.entity';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { Invoice, InvoiceItem } from '../invoices/invoice.entity';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { RagTombstone } from '../knowledge/rag-tombstone.entity';
import { Project } from '../projects/project.entity';
import { Activity } from '../prospects/activity.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntry } from '../time-entries/time-entry.entity';
import { NotificationRead } from '../notifications/notification-read.entity';
import { User } from '../users/user.entity';
import { SavedView } from '../views/saved-view.entity';

export const ENTITIES = [User, Prospect, Activity, FollowUp, Project, Task, TimeEntry, Invoice, InvoiceItem, KnowledgeDoc, RagTombstone, Conversation, ChatMessage, AgentMemory, NotificationRead, SavedView];
