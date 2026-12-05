import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/media/$id")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { getMediaFromMongo } = await import("@/lib/media-model.server");
        const media = await getMediaFromMongo(params.id);
        if (!media) {
          return new Response("Not found", { status: 404 });
        }

        return new Response(new Uint8Array(media.data), {
          status: 200,
          headers: {
            "Content-Type": media.contentType,
            "Content-Length": String(media.data.byteLength),
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      },
    },
  },
});
