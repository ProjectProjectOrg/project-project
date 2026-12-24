import "./styles.css"
import { createRoot } from "react-dom/client"

import { CardApp } from "./components/CardApp"

const root = document.getElementById("root")
if (root !== null) createRoot(root).render(<CardApp />)
