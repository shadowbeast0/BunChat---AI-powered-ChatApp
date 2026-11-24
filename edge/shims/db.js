const pick = (name) => () => __ctx.data[name];
module.exports = {
  getDB() {},
  loadMessages: pick("messages"),
  loadUsers: pick("users"),
  loadGroups: pick("groups"),
  loadRooms: pick("rooms"),
  loadPosts: pick("posts"),
  loadModerationScores: () => ({ ...__ctx.data.scores }),
  loadRoomModerationLogs: pick("logs"),
  syncMessages() {},
  syncUsers() {},
  syncGroups() {},
  syncRooms() {},
  syncPosts() {},
  syncModerationScores(scores) { __ctx.scores = scores; },
  syncRoomModerationLogs() {},
};
