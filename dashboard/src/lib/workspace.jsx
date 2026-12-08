import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const WorkspaceContext = createContext(null);
const noop = () => {};
const EMPTY_WORKSPACE = { time: 0, timeRef: { current: 0 }, setTime: noop, subscribe: () => noop() };

export function WorkspaceProvider({ jobId, clipIndex, children, onDirtyChange }) {
    const [timelineDock, setTimelineDock] = useState(null);
    const [viewportDock, setViewportDock] = useState(null);
    const [viewportOverride, setViewportOverride] = useState(false);
    const [dirty, setDirtyState] = useState(false);
    const onDirtyRef = useRef(onDirtyChange);
    onDirtyRef.current = onDirtyChange;
    const setDirty = useCallback((value) => { setDirtyState(value); onDirtyRef.current?.(value); }, []);
    const timeRef = useRef(0);
    const listenersRef = useRef(new Set());
    const lastPublishedRef = useRef(0);
    const trailingTimerRef = useRef(null);
    const [time, setVisibleTime] = useState(0);

    const publish = useCallback((value) => {
        lastPublishedRef.current = Date.now();
        setVisibleTime(value);
        listenersRef.current.forEach((listener) => listener(value));
    }, []);

    const setTime = useCallback((next) => {
        const value = Math.max(0, Number(next) || 0);
        timeRef.current = value;
        const now = Date.now();
        const elapsed = now - lastPublishedRef.current;
        if (elapsed >= 240) {
            if (trailingTimerRef.current) {
                clearTimeout(trailingTimerRef.current);
                trailingTimerRef.current = null;
            }
            publish(value);
        } else if (!trailingTimerRef.current) {
            trailingTimerRef.current = setTimeout(() => {
                trailingTimerRef.current = null;
                publish(timeRef.current);
            }, 240 - elapsed);
        }
    }, [publish]);

    useEffect(() => {
        if (trailingTimerRef.current) {
            clearTimeout(trailingTimerRef.current);
            trailingTimerRef.current = null;
        }
        timeRef.current = 0;
        lastPublishedRef.current = 0;
        setVisibleTime(0);
        listenersRef.current.forEach((listener) => listener(0));
        return () => {
            if (trailingTimerRef.current) {
                clearTimeout(trailingTimerRef.current);
                trailingTimerRef.current = null;
            }
        };
    }, [jobId, clipIndex]);

    const subscribe = useCallback((listener) => {
        listenersRef.current.add(listener);
        return () => listenersRef.current.delete(listener);
    }, []);

    return (
        <WorkspaceContext.Provider value={{ time, timeRef, setTime, subscribe, dirty, setDirty, timelineDock, setTimelineDock, viewportDock, setViewportDock, viewportOverride, setViewportOverride }}>
            {children}
        </WorkspaceContext.Provider>
    );
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export function useWorkspace() {
    return useContext(WorkspaceContext) || EMPTY_WORKSPACE;
}

// eslint-disable-next-line react-refresh/only-export-components -- shared shell slot
export function useWorkspaceTimelineDock() {
    return useContext(WorkspaceContext)?.timelineDock || null;
}

// eslint-disable-next-line react-refresh/only-export-components -- shared shell slot
export function useWorkspaceViewportDock() {
    return useContext(WorkspaceContext)?.viewportDock || null;
}

// eslint-disable-next-line react-refresh/only-export-components -- shared shell slot
export function useWorkspaceViewportOverride() {
    return useContext(WorkspaceContext)?.setViewportOverride || noop;
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export function useWorkspaceDirty(isDirty) {
    const workspace = useContext(WorkspaceContext);
    const setDirty = workspace?.setDirty;
    useEffect(() => {
        if (!setDirty) return undefined;
        setDirty(!!isDirty);
        return () => setDirty(false);
    }, [setDirty, isDirty]);
    return workspace?.dirty || false;
}
