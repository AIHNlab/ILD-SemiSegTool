import React, { useEffect, useState, useCallback } from 'react';
import { SidePanel } from '@ohif/ui-next';
import { Types } from '@ohif/core';

const DEFAULT_WIDTH = 280; // SidePanel's own default
const MIN_WIDTH = 240;
const clampWidth = (value: number) =>
  Math.round(Math.min(Math.max(value, MIN_WIDTH), Math.max(MIN_WIDTH, window.innerWidth * 0.6)));

export type SidePanelWithServicesProps = {
  servicesManager: AppTypes.ServicesManager;
  side: 'left' | 'right';
  className?: string;
  activeTabIndex: number;
  tabs: any;
  expandedWidth?: number;
};

const SidePanelWithServices = ({
  servicesManager,
  side,
  activeTabIndex: activeTabIndexProp,
  tabs: tabsProp,
  expandedWidth,
  ...props
}: SidePanelWithServicesProps) => {
  const panelService = servicesManager?.services?.panelService;

  // Resizable: drag the panel's inner edge. The width is remembered per side
  // in this browser; double-click the edge for the default again.
  const defaultWidth = expandedWidth ?? DEFAULT_WIDTH;
  const storageKey = `ild-sidepanel-width-${side}`;
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      return saved ? clampWidth(saved) : defaultWidth;
    } catch (e) {
      return defaultWidth;
    }
  });
  const saveWidth = (value: number) => {
    try {
      localStorage.setItem(storageKey, String(value));
    } catch (e) {
      // private window / storage blocked: just not remembered
    }
  };
  const onResizeStart = (evt: React.PointerEvent) => {
    evt.preventDefault();
    const startX = evt.clientX;
    const startWidth = width;
    let current = startWidth;
    const previousSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    const onMove = (e: PointerEvent) => {
      const delta = side === 'right' ? startX - e.clientX : e.clientX - startX;
      current = clampWidth(startWidth + delta);
      setWidth(current);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.userSelect = previousSelect;
      document.body.style.cursor = '';
      saveWidth(current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  const onResizeReset = () => {
    setWidth(defaultWidth);
    saveWidth(defaultWidth);
  };

  // Tracks whether this SidePanel has been opened at least once since this SidePanel was inserted into the DOM.
  // Thus going to the Study List page and back to the viewer resets this flag for a SidePanel.
  const [sidePanelOpen, setSidePanelOpen] = useState(activeTabIndexProp !== null);
  const [activeTabIndex, setActiveTabIndex] = useState(activeTabIndexProp);
  const [tabs, setTabs] = useState(tabsProp ?? panelService.getPanels(side));

  const handleActiveTabIndexChange = useCallback(({ activeTabIndex }) => {
    setActiveTabIndex(activeTabIndex);
    setSidePanelOpen(activeTabIndex !== null);
  }, []);

  const handleOpen = useCallback(() => {
    setSidePanelOpen(true);
    // If panel is being opened but no tab is active, set first tab as active
    if (activeTabIndex === null && tabs.length > 0) {
      setActiveTabIndex(0);
    }
  }, [activeTabIndex, tabs]);

  const handleClose = useCallback(() => {
    setSidePanelOpen(false);
    setActiveTabIndex(null);
  }, []);

  /** update the active tab index from outside */
  useEffect(() => {
    setActiveTabIndex(activeTabIndexProp);
  }, [activeTabIndexProp]);

  useEffect(() => {
    const { unsubscribe } = panelService.subscribe(
      panelService.EVENTS.PANELS_CHANGED,
      panelChangedEvent => {
        if (panelChangedEvent.position !== side) {
          return;
        }

        setTabs(panelService.getPanels(side));
      }
    );

    return () => {
      unsubscribe();
    };
  }, [panelService, side]);

  useEffect(() => {
    const activatePanelSubscription = panelService.subscribe(
      panelService.EVENTS.ACTIVATE_PANEL,
      (activatePanelEvent: Types.ActivatePanelEvent) => {
        if (sidePanelOpen || activatePanelEvent.forceActive) {
          const tabIndex = tabs.findIndex(tab => tab.id === activatePanelEvent.panelId);
          if (tabIndex !== -1) {
            setActiveTabIndex(tabIndex);
          }
        }
      }
    );

    return () => {
      activatePanelSubscription.unsubscribe();
    };
  }, [tabs, sidePanelOpen, panelService]);

  return (
    <div className="relative flex h-full shrink-0">
      <SidePanel
        {...props}
        side={side}
        tabs={tabs}
        activeTabIndex={activeTabIndex}
        onOpen={handleOpen}
        onClose={handleClose}
        onActiveTabIndexChange={handleActiveTabIndexChange}
        expandedWidth={width}
      />
      {sidePanelOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          title="Drag to resize - double-click for the default width"
          onPointerDown={onResizeStart}
          onDoubleClick={onResizeReset}
          className="hover:bg-primary-main/60 absolute top-0 z-20 h-full w-2 cursor-col-resize touch-none transition-colors"
          style={side === 'right' ? { left: -4 } : { right: -4 }}
        />
      )}
    </div>
  );
};

export default SidePanelWithServices;
