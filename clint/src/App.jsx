// src/App.jsx
import React from "react";
import { Routes, Route, BrowserRouter } from "react-router-dom";

import EditorPage from "./pages/EditorPage";
import "react-toastify/dist/ReactToastify.css";
import Home from "./pages/Home";
import { SocketProvider } from "./context/SocketContext";
import { AIProvider } from "./context/AIContext";
import CustomToastContainer from "./components/CustomToastContainer";
import { TooltipProvider } from "./components/ui/tooltip";
import { ServerStatusBanner } from "./components/ServerStatusBanner";

const App = () => {
  return (
    <TooltipProvider delayDuration={250}>
      <AIProvider>
        <BrowserRouter>
          <SocketProvider>
            <ServerStatusBanner />
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/editor/:roomId" element={<EditorPage />} />
            </Routes>
            <CustomToastContainer />
          </SocketProvider>
        </BrowserRouter>
      </AIProvider>
    </TooltipProvider>
  );
};

export default App;
