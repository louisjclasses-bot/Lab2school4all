// Remplace @excalidraw/mermaid-to-excalidraw (et donc Mermaid, KaTeX et leurs dependances).
// SD n'utilise pas la conversion "texte vers diagramme".
export async function parseMermaidToExcalidraw() {
  throw new Error("Mermaid exclu du bundle SD");
}
export default { parseMermaidToExcalidraw };
