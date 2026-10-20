import type { EVM, XyzwSession } from ".";
import { gameLogger } from "@/utils/logger";
import { useTokenStore } from "../tokenStore";

// 处理加钟/时钟相关事件，触发获取角色信息以更新状态
export const RolePlugin = ({
  onSome,
  $emit
}: EVM) => {

  onSome(["role_getroleinforesp", "role_getroleinfo"], async (data: XyzwSession) => {
    gameLogger.verbose(`收到角色信息事件: ${data.tokenId}`, data);
    const { body, tokenId } = data;
    data.gameData.value.roleInfo = body;
    data.gameData.value.lastUpdated = new Date().toISOString();
    if (body.role?.study?.maxCorrectNum !== undefined) {
      $emit.emit("I-study", data);
    }

    // 从角色信息中提取游戏名称、头像和服务器信息，并同步到后端
    const tokenStore = useTokenStore();
    const saved = await tokenStore.syncTokenIdentity(tokenId, body);
    if (!saved) {
      gameLogger.warn(`角色身份信息未保存到后端: ${tokenId}`);
    }
  });
}
