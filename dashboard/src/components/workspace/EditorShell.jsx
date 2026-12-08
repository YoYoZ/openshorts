import React, { useCallback } from 'react';
import DraftPlayer from '../DraftPlayer';
import { useWorkspace } from '../../lib/workspace';

export default function EditorShell({ children, overlay }) {
    const workspace = useWorkspace();
    const setDock = workspace.setTimelineDock;
    const dockRef = useCallback((node) => setDock?.(node), [setDock]);
    const setViewport = workspace.setViewportDock;
    const viewportRef = useCallback((node) => setViewport?.(node), [setViewport]);
    return <div className="h-full min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-3 p-3">
            <aside className={`w-full ${workspace.viewportOverride ? 'md:w-3/5' : 'md:w-1/3'} min-w-0 min-h-[30vh] md:min-h-0 flex items-center justify-center`}><div className={workspace.viewportOverride ? 'relative w-full h-full max-w-full' : 'relative h-full max-h-full aspect-[9/16] max-w-full'}>
                <div className={workspace.viewportOverride ? 'hidden' : 'absolute inset-0'}><DraftPlayer overlay={overlay} /></div>
                <div ref={viewportRef} className={workspace.viewportOverride ? 'absolute inset-0' : 'hidden'} />
            </div></aside>
            <section className={`w-full ${workspace.viewportOverride ? 'md:w-2/5' : 'md:w-2/3'} min-w-0 min-h-0 overflow-y-auto custom-scrollbar`}>{children}</section>
        </div>
        <div ref={dockRef} id="workspace-timeline-dock" className="w-full shrink-0 max-h-[180px] overflow-y-auto custom-scrollbar" />
    </div>;
}
