export function createAccountBatch(deps) {
  const { isRunning, selectedTokens, shouldStop, tokens, addLog, tokenStore,
    tokenStatus, ensureConnection, releaseConnectionSlot, currentRunningTokenId, message } = deps;
  const runAccountBatch = async (label, execute, shouldSkip) => {
    if (isRunning.value || !selectedTokens.value.length) return;
    const ids = [...new Set(selectedTokens.value)];
    isRunning.value = true;
    shouldStop.value = false;
    const checkStop = () => {
      if (shouldStop.value) throw new Error("任务已停止");
    };
    const runAccount = async (tokenId) => {
      const token = tokens.value.find((t) => t.id === tokenId);
      const log = (text, type = "info") =>
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token?.name ?? "已移除的账号"} ${text}`,
          type,
        });
      const send = async (cmd, params = {}, timeout = 5000) => {
        checkStop();
        const result = await tokenStore.sendMessageWithPromise(
          tokenId,
          cmd,
          params,
          timeout,
        );
        checkStop();
        return result;
      };
      let ownsSlot = false;
      tokenStatus.value[tokenId] = "waiting";
      try {
        checkStop();
        if (!token) throw new Error("账号已移除");
        await ensureConnection(tokenId, 2, (owned) => {
          ownsSlot = owned;
        });
        checkStop();
        tokenStatus.value[tokenId] = "running";
        log(`开始${label}`);
        const summary = await execute(send, log);
        checkStop();
        tokenStatus.value[tokenId] = "completed";
        if (summary) log(summary, "success");
      } catch (error) {
        if (shouldStop.value || error?.interrupted) {
          tokenStatus.value[tokenId] = "stopped";
          log(`${label}已停止`, "warning");
        } else if (shouldSkip?.(error)) {
          tokenStatus.value[tokenId] = "completed";
          log(`${label}模块未开启，已跳过`, "warning");
        } else {
          tokenStatus.value[tokenId] = "failed";
          log(`${label}失败，${error?.message || error}`, "error");
        }
      } finally {
        if (ownsSlot) {
          try {
            tokenStore.closeWebSocketConnection(tokenId);
          } catch (error) {
            log(`关闭连接失败，${error.message}`, "warning");
          } finally {
            releaseConnectionSlot();
          }
        }
      }
    };
    try {
      await Promise.all(ids.map(runAccount));
    } finally {
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }
    if (
      shouldStop.value ||
      ids.some((id) => tokenStatus.value[id] === "stopped")
    )
      message.warning(`批量${label}已停止`);
    else if (ids.some((id) => tokenStatus.value[id] === "failed"))
      message.warning(`批量${label}结束，部分账号未完成`);
    else message.success(`批量${label}结束`);
  };

  return runAccountBatch;
}
