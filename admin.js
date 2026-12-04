파일: admin.js
적용 위치: /api/admin/status 라우트

[기존 코드 검색]
    (_req, res) => {
      const players = [...clients.values()]
        .filter(p => p.ready)
        .map(p => ({

[위 부분을 아래로 교체]
    async (_req, res) => {
      const onlinePlayers = [...clients.values()].filter(p => p.ready);
      let inventoryCounts = null;
      try {
        inventoryCounts = await raid.inventory.countsForOnline(
          onlinePlayers.map(p => p.inventoryHash)
        );
      } catch (error) {
        console.error('[ADMIN] 접속자 결정 수량 조회 실패:', error);
      }
      const players = onlinePlayers.map(p => ({

[기존 코드 검색]
          joinedAt: p.joinedAt
        }));

[위 부분을 아래로 교체]
          joinedAt: p.joinedAt,
          crystalCount: inventoryCounts && p.inventoryHash
            ? (inventoryCounts[p.inventoryHash] ?? 0)
            : null
        }));

기존 const mem = process.memoryUsage(); 아래 코드는 그대로 둡니다.
