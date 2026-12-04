// Apply stored sidebar geometry before the document body is painted.
(()=>{let collapsed=false;try{collapsed=localStorage.getItem('contact-sidebar-collapsed')==='true'}catch{}document.documentElement.dataset.navCollapsed=String(collapsed&&matchMedia('(min-width:901px)').matches);document.documentElement.dataset.navReady='false';})();
