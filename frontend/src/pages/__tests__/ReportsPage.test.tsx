import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { ReportsPage } from "../ReportsPage";

const {
  isFirebaseAuthReadyMock,
  subscribeToAuthStateMock,
} = vi.hoisted(() => ({
  isFirebaseAuthReadyMock: vi.fn(() => false),
  subscribeToAuthStateMock: vi.fn(),
}));

vi.mock("../../services/authService", async () => {
  const actual = await vi.importActual<typeof import("../../services/authService")>(
    "../../services/authService",
  );
  return {
    ...actual,
    isFirebaseAuthReady: isFirebaseAuthReadyMock,
    subscribeToAuthState: subscribeToAuthStateMock,
  };
});

describe("ReportsPage — Step 6 Personal Reports UI", () => {
  beforeEach(() => {
    localStorage.clear();
    isFirebaseAuthReadyMock.mockReturnValue(false);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("1. renders empty state initially in guest mode", async () => {
    render(
      <AuthProvider>
        <MemoryRouter>
          <ReportsPage />
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Rapports climatiques personnels")).toBeTruthy();
      expect(screen.getByText("Aucun rapport climatique")).toBeTruthy();
      expect(screen.getByText("Stockage local (invité)")).toBeTruthy();
    });
  });

  it("2. allows creating a demo report in guest mode and renders it in the list", async () => {
    render(
      <AuthProvider>
        <MemoryRouter>
          <ReportsPage />
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Créer un rapport exemple/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Créer un rapport exemple/i }));

    await waitFor(() => {
      expect(screen.getByText("Rapport exemple — Rabat, Voyageur")).toBeTruthy();
      expect(screen.getByText(/Modéré/i)).toBeTruthy();
      expect(screen.getByRole("button", { name: /Ouvrir/i })).toBeTruthy();
    });
  });

  it("3. opens a report detail, displays risk snapshot, and edits personal notes", async () => {
    render(
      <AuthProvider>
        <MemoryRouter>
          <ReportsPage />
        </MemoryRouter>
      </AuthProvider>,
    );

    // Create demo
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Créer un rapport exemple/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Créer un rapport exemple/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Ouvrir/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Ouvrir/i }));

    // Verify detail elements
    await waitFor(() => {
      expect(screen.getByText("Analyse et recommandations")).toBeTruthy();
      expect(screen.getByText(/isOfficialWarning :/i)).toBeTruthy();
      expect(screen.getByText("Notes personnelles")).toBeTruthy();
    });

    // Edit notes
    fireEvent.click(screen.getByRole("button", { name: /Modifier/i }));
    const textarea = screen.getByPlaceholderText(/Ajoutez vos observations personnelles/i);
    fireEvent.change(textarea, { target: { value: "Mes nouvelles notes importantes" } });
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer/i }));

    await waitFor(() => {
      expect(screen.getByText("Mes nouvelles notes importantes")).toBeTruthy();
    });
  });

  it("4. toggles checklist item in report detail and adds a new task", async () => {
    render(
      <AuthProvider>
        <MemoryRouter>
          <ReportsPage />
        </MemoryRouter>
      </AuthProvider>,
    );

    // Create demo
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Créer un rapport exemple/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Créer un rapport exemple/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Ouvrir/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Ouvrir/i }));

    await waitFor(() => {
      expect(screen.getByText("Vérifier la météo au départ")).toBeTruthy();
    });

    // Toggle task
    const toggleButtons = screen.getAllByLabelText(/Marquer comme fait/i);
    fireEvent.click(toggleButtons[0]);

    // Add new task
    const input = screen.getByPlaceholderText("Ajouter une tâche...");
    fireEvent.change(input, { target: { value: "Prendre une trousse de secours" } });
    fireEvent.click(screen.getByRole("button", { name: /Ajouter/i }));

    await waitFor(() => {
      expect(screen.getByText("Prendre une trousse de secours")).toBeTruthy();
    });
  });

  it("5. allows deleting a report after confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(
      <AuthProvider>
        <MemoryRouter>
          <ReportsPage />
        </MemoryRouter>
      </AuthProvider>,
    );

    // Create demo
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Créer un rapport exemple/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Créer un rapport exemple/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Supprimer/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Supprimer/i }));

    await waitFor(() => {
      expect(screen.getByText("Aucun rapport climatique")).toBeTruthy();
    });
  });
});
