// Point d'entree du bundle Excalidraw pour le spike tableau de SD.
// Expose l'API utile sur window.SDExcalidraw : le code de SD reste du JavaScript sans build
// (pas de JSX : React.createElement).
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as Excalidraw from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";

window.SDExcalidraw = {
  React,
  createRoot,
  ...Excalidraw,
  bundleInfo: { excalidraw: "0.18.1", react: React.version },
};
