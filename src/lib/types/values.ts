export enum Roles {
  STAFF = 1 << 0, // user is a staff member
  BOT = 1 << 1, // user is a bot
  VERIFIED = 1 << 2, // user (whether bot or not) is verified
}

export enum WebSocketOP {
  HELLO = 0,
  JOIN = 1,
  LEAVE = 2,
  MESSAGE_CREATE = 3,
  MESSAGE_UPDATE = 4,
  MESSAGE_DELETE = 5,
  /** sent only to a mentioned user, with the message as payload */
  MENTION = 6,
  /** client -> server, must be the first frame: { type: 'Bearer', token } */
  IDENTIFY = 7,
  /** another page or device of ours has read further in a channel */
  READ = 8,
  /** 9 to 14: what changed about servers and people, see lib/changes.ts */
  MEMBER_JOIN = 9,
  MEMBER_LEAVE = 10,
  /** the server was deleted, or we are not in it any more */
  GUILD_DELETE = 11,
  USER_UPDATE = 12,
  GUILD_UPDATE = 13,
  /** we made or joined it, maybe in another tab */
  GUILD_CREATE = 14,
}

export enum ChannelTypes {
  DM = 0,
  TEXT = 1,
  VOICE = 2,
}

export enum ChannelPermissions {
  PUBLIC = 1 << 0,
}
