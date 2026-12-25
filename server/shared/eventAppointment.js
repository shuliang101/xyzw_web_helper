// 客户端与后台共用。旧配置未设置预约开关时默认开启。
export function addEventAppointment(tasks, settings, send, log) {
  if (settings.appointEvent === false) return;
  tasks.push({
    name: '预约当前赛事',
    execute: () => appointEvent(send, log),
  });
}

export async function appointEvent(send, log) {
  try {
    const info = await send('pkroom_getfightroominfo', {});
    const room = info?.roomInfo?.roomId ? info.roomInfo : info;
    const id = room?.roomId;
    if (!id || id === '0' || Number(id) < 0) return log('暂无可预约赛事，已跳过');
    const name = room.roomName || id;
    if (room.isAppointed === true || info?.myInfo?.isAppointed === true) {
      return log('赛事已预约，跳过 ' + name);
    }
    await send('pkroom_appoint', {});
    log('已预约赛事 ' + name, 'success');
  } catch (error) {
    const text = String(error?.message || error).replace(/^(?:服务器错误[:：]\s*\d+\s*-|\[\d+\])\s*/, '');
    if (/^(?:感谢您预约本场比赛(?:，开赛后可领取奖励)?|(?:本场比赛)?已经?预约)[。！!]?$/.test(text)) {
      return log('赛事已预约', 'success');
    }
    if (/^(?:暂无赛事|暂无可预约赛事|本场比赛已结束|活动未开启|模块未开启|room not found)[。！!]?$/i.test(text) || /^(?:服务器错误[:：]\s*|\[)200160\b/.test(error?.message)) {
      return log('赛事不可预约，已跳过');
    }
    throw error;
  }
}
