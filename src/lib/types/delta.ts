import type { ChannelTypes } from './values';

// User & Member Interfaces

export interface PrivateUser {
  id: string;
  username: string;
  handle: string;
  avatar: string | null;
  roles: number;
  disabled: boolean;
  deleted: boolean;
  bot: boolean;
  system: boolean;
  domain?: string;
}

export interface IUser {
  id: string;
  username: string;
  handle: string;
  avatar: string | null;
  roles: number;
  password: string;
  disabled: boolean;
  deleted: boolean;
  bot: boolean;
  system: boolean;
  token: string;
  guilds: IGuild[];
  /** the server they are from, only for people of other servers: `username` is `noro@b.example` then */
  domain?: string;
}

// Message Interface
export interface IMessage {
  id: string;
  content: string;
  embeds: IEmbed[];
  system: boolean;
  author: PrivateUser;
  channelId: string;
  guildId: string | null;
  ephemeral: boolean;
  readBy: string[];
  createdAt: Date;
  mentions: {
    [id: string]: string;
  };
  /** what the message was sent with; only the author gets it, right after sending */
  nonce?: string;
  /** our server can't tell yet whether the author wrote it, as they and the server it is in are on two others */
  unverified?: boolean;
}

export interface IEmbed {
  type: 'image' | 'video' | 'link';
  title?: string;
  url?: string;
  image?: {
    url: string;
    width?: number;
    height?: number;
  };
  description?: string;
  thumbnail?: string;
}

// Guild & Channel Interface
export interface IGuild {
  id: string;
  name: string;
  icon: string | null;
  memberCount: number;
  members: string[];
  ownerId: string;
  channels: IChannel[];
  deleted: boolean;
  /** where it lives and what others need to join it, only when that is another Delta server */
  domain?: string;
  address?: string;
  /** people from other Delta servers may join */
  federated?: boolean;
}

export interface IChannel {
  id: string;
  name: string;
  stickyMessage?: IMessage;
  messages: number;
  guildId: string;
  members: string[];
  type: ChannelTypes;
  permissions: number;
}
