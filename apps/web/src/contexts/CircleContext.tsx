import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type {
  Circle,
  CircleListItem,
  CircleDetailsResponse,
  CircleRole,
  CreateCircleInput,
} from '@kinova/shared';
import { useAuth } from './AuthContext';
import { api } from '../lib/api';

export const STORAGE_KEY_SELECTED_CIRCLE = 'kinova_selected_circle_id';

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const defaultStorage: StorageAdapter = {
  getItem: (key) => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage.getItem(key);
      }
    } catch {
      // Storage access may be blocked in sandboxed or private browsing environments
    }
    return null;
  },
  setItem: (key, val) => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, val);
      }
    } catch {
      // Ignore storage errors
    }
  },
  removeItem: (key) => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors
    }
  },
};

export interface CircleState {
  circles: CircleListItem[];
  currentCircleId: string | null;
  currentCircle: CircleListItem | null;
  currentCircleDetails: CircleDetailsResponse | null;
  loading: boolean;
  detailsLoading: boolean;
  error: string | null;
}

export interface CircleContextType extends CircleState {
  selectCircle: (id: string) => Promise<void>;
  refreshCircles: () => Promise<void>;
  refreshCircleDetails: () => Promise<void>;
  createCircle: (input: CreateCircleInput) => Promise<{ circle: Circle; myRole: CircleRole }>;
  updateCircle: (input: { name?: string; recipientName?: string }) => Promise<Circle>;
  clearError: () => void;
}

/**
 * CircleStore manages circle state, selection, storage persistence,
 * race condition defense, and stale-detail suppression.
 */
export class CircleStore {
  private state: CircleState;
  private listeners = new Set<() => void>();
  private storage: StorageAdapter;
  private activeCirclesRequestId = 0;
  private activeDetailsRequestId = 0;
  private currentUserId: string | null = null;
  private isAuthLoading = true;

  constructor(options?: { storage?: StorageAdapter; initialState?: Partial<CircleState> }) {
    this.storage = options?.storage || defaultStorage;
    this.state = {
      circles: [],
      currentCircleId: null,
      currentCircle: null,
      currentCircleDetails: null,
      loading: true,
      detailsLoading: false,
      error: null,
      ...options?.initialState,
    };
  }

  public getState = (): CircleState => {
    return this.state;
  };

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(partial: Partial<CircleState>): void {
    const next = { ...this.state, ...partial };
    // Maintain derived currentCircle
    next.currentCircle = next.circles.find((c) => c.id === next.currentCircleId) ?? null;
    this.state = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * Responds to Supabase auth lifecycle updates.
   * Cleans up all state and storage on sign-out, or triggers circle loading on sign-in.
   */
  public handleAuthChange = (
    user: { id: string } | null,
    authLoading: boolean
  ): void => {
    if (authLoading) {
      this.isAuthLoading = true;
      return;
    }

    this.isAuthLoading = false;
    const nextUserId = user?.id ?? null;
    const userChanged = nextUserId !== this.currentUserId;
    this.currentUserId = nextUserId;

    if (!nextUserId) {
      // Invalidate all pending in-flight network requests
      this.activeCirclesRequestId++;
      this.activeDetailsRequestId++;

      // Clean up localStorage and state completely on sign-out
      this.storage.removeItem(STORAGE_KEY_SELECTED_CIRCLE);
      this.setState({
        circles: [],
        currentCircleId: null,
        currentCircleDetails: null,
        loading: false,
        detailsLoading: false,
        error: null,
      });
      return;
    }

    if (userChanged) {
      this.loadCircles();
    }
  };

  /**
   * Loads the authenticated user's circle list.
   * Restores stored selection only if valid in the API response; otherwise selects the first active circle.
   */
  public loadCircles = async (preferCircleId?: string | null): Promise<void> => {
    const reqId = ++this.activeCirclesRequestId;
    this.setState({ loading: true, error: null });

    try {
      const res = await api.circles.list();
      // Drop response if superseded by a newer request or if user signed out
      if (reqId !== this.activeCirclesRequestId || !this.currentUserId) {
        return;
      }

      const fetchedCircles = res.data || [];

      if (fetchedCircles.length === 0) {
        this.storage.removeItem(STORAGE_KEY_SELECTED_CIRCLE);
        this.setState({
          circles: [],
          currentCircleId: null,
          currentCircleDetails: null,
          loading: false,
          detailsLoading: false,
        });
        return;
      }

      // Check stored selection against the actual API response
      const storedId = preferCircleId ?? this.storage.getItem(STORAGE_KEY_SELECTED_CIRCLE);
      let targetCircleId: string | null = null;

      if (storedId && fetchedCircles.some((c) => c.id === storedId)) {
        targetCircleId = storedId;
      } else {
        // Otherwise pick the first active circle, or fallback to first circle
        const firstActive = fetchedCircles.find((c) => c.status === 'ACTIVE');
        targetCircleId = firstActive ? firstActive.id : fetchedCircles[0].id;
      }

      this.storage.setItem(STORAGE_KEY_SELECTED_CIRCLE, targetCircleId);

      // If switching or refreshing, clear details if they don't match target circle
      const existingDetails =
        this.state.currentCircleDetails?.circle.id === targetCircleId
          ? this.state.currentCircleDetails
          : null;

      this.setState({
        circles: fetchedCircles,
        currentCircleId: targetCircleId,
        currentCircleDetails: existingDetails,
        loading: false,
      });

      if (targetCircleId) {
        await this.fetchCircleDetails(targetCircleId);
      }
    } catch (err: any) {
      if (reqId !== this.activeCirclesRequestId || !this.currentUserId) {
        return;
      }
      const message = err?.message || 'Failed to load circles';
      this.setState({
        circles: [],
        currentCircleId: null,
        currentCircleDetails: null,
        loading: false,
        detailsLoading: false,
        error: message,
      });
    }
  };

  /**
   * Fetches circle details while strictly preventing stale details display across circles.
   */
  public fetchCircleDetails = async (circleId: string): Promise<void> => {
    const reqId = ++this.activeDetailsRequestId;

    // Critical security invariant: Immediately clear stale details
    this.setState({
      currentCircleDetails: null,
      detailsLoading: true,
    });

    try {
      const res = await api.circles.getDetails(circleId);
      if (reqId !== this.activeDetailsRequestId || !this.currentUserId) {
        // Drop stale response
        return;
      }

      this.setState({
        currentCircleDetails: res.data,
        detailsLoading: false,
      });
    } catch (err: any) {
      if (reqId !== this.activeDetailsRequestId || !this.currentUserId) {
        return;
      }
      const message = err?.message || 'Failed to load circle details';
      this.setState({
        currentCircleDetails: null,
        detailsLoading: false,
        error: message,
      });
    }
  };

  /**
   * Switches the active circle. Validates membership before switching.
   */
  public selectCircle = async (id: string): Promise<void> => {
    const target = this.state.circles.find((c) => c.id === id);
    if (!target) {
      const message = `Cannot select circle ${id}: user is not a member of this circle`;
      this.setState({ error: message });
      throw new Error(message);
    }

    if (this.state.currentCircleId === id && this.state.currentCircleDetails) {
      return;
    }

    this.storage.setItem(STORAGE_KEY_SELECTED_CIRCLE, id);
    this.setState({
      currentCircleId: id,
      error: null,
    });

    await this.fetchCircleDetails(id);
  };

  public refreshCircles = async (): Promise<void> => {
    await this.loadCircles(this.state.currentCircleId);
  };

  public refreshCircleDetails = async (): Promise<void> => {
    if (!this.state.currentCircleId) return;
    await this.fetchCircleDetails(this.state.currentCircleId);
  };

  public createCircle = async (
    input: CreateCircleInput
  ): Promise<{ circle: Circle; myRole: CircleRole }> => {
    this.setState({ error: null });
    try {
      const res = await api.circles.create(input);
      const newCircle = res.data.circle;
      // Refresh circles list and select the newly created circle
      await this.loadCircles(newCircle.id);
      return res.data;
    } catch (err: any) {
      const message = err?.message || 'Failed to create circle';
      this.setState({ error: message });
      throw err;
    }
  };

  public updateCircle = async (input: {
    name?: string;
    recipientName?: string;
  }): Promise<Circle> => {
    if (!this.state.currentCircleId) {
      const message = 'No circle selected to update';
      this.setState({ error: message });
      throw new Error(message);
    }

    this.setState({ error: null });
    try {
      const res = await api.circles.update(this.state.currentCircleId, input);
      await this.refreshCircles();
      await this.refreshCircleDetails();
      return res.data;
    } catch (err: any) {
      const message = err?.message || 'Failed to update circle';
      this.setState({ error: message });
      throw err;
    }
  };

  public clearError = (): void => {
    this.setState({ error: null });
  };
}

export const CircleContext = createContext<CircleContextType | undefined>(undefined);

export function CircleProvider({
  children,
  store: injectedStore,
}: {
  children: ReactNode;
  store?: CircleStore;
}) {
  const { user, loading: authLoading } = useAuth();
  const storeRef = useRef<CircleStore | null>(null);

  if (!storeRef.current) {
    storeRef.current = injectedStore || new CircleStore();
  }
  const store = storeRef.current;

  const state = useSyncExternalStore(
    store.subscribe,
    store.getState,
    store.getState
  );

  useEffect(() => {
    store.handleAuthChange(user, authLoading);
  }, [user, authLoading, store]);

  const value = useMemo<CircleContextType>(
    () => ({
      ...state,
      selectCircle: store.selectCircle,
      refreshCircles: store.refreshCircles,
      refreshCircleDetails: store.refreshCircleDetails,
      createCircle: store.createCircle,
      updateCircle: store.updateCircle,
      clearError: store.clearError,
    }),
    [state, store]
  );

  return <CircleContext.Provider value={value}>{children}</CircleContext.Provider>;
}

export function useCircle(): CircleContextType {
  const context = useContext(CircleContext);
  if (context === undefined) {
    throw new Error('useCircle must be used within a CircleProvider');
  }
  return context;
}

export const useCircles = useCircle;
