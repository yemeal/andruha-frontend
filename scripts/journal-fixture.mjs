// Локальная страница журнала для браузерных проверок без сети.
export function journalSocket(
  socket,
  read = () => ({ items: [], cursor: "sample", hasMore: false }),
) {
  socket.onMessage(async (data) => {
    const frame = JSON.parse(data);
    if (frame.type !== "sync.request.v1") return;
    const payload = await read(frame.payload.cursor);
    socket.send(
      JSON.stringify({
        type: payload.code ? "error.v1" : "sync.page.v1",
        requestId: frame.requestId,
        payload,
      }),
    );
  });
  socket.send(
    JSON.stringify({
      type: "connection.ready.v1",
      payload: { syncAvailable: true, sendAvailable: true },
    }),
  );
}
