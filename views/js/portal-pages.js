'use strict';
(() => {
  // Keep mobile field labels aligned with the rendered columns, including role-specific actions.
  function labelRows(table) {
    const headers = Array.from(table.tHead?.rows[0]?.cells || [], cell => cell.textContent.trim());
    for (const row of table.tBodies[0]?.rows || []) {
      for (const cell of row.cells) {
        if (cell.colSpan === 1 && !cell.dataset.label) cell.dataset.label = headers[cell.cellIndex] || '';
      }
    }
  }
  document.querySelectorAll('table.vv-stack').forEach(labelRows);
  const $ = window.jQuery;
  if (!$?.fn?.dataTable) return;
  $(document).on('draw.dt','table.vv-stack',function(){labelRows(this);});
  // The compact cards hide the column headings, so retain sorting in a menu.
  document.querySelectorAll('table.vv-stack').forEach(table=>{
    if (!$.fn.dataTable.isDataTable(table)) return;
    const api = $(table).DataTable();
    const select = document.createElement('select');
    select.className = 'form-control vv-sort';
    select.setAttribute('aria-label','Sort records');
    select.add(new Option('Sort records',''));
    const columns = api.settings()[0].aoColumns;
    columns.forEach((column,index)=>{
      const title = column.nTh.textContent.trim();
      if (!column.bSortable || !title || /^actions?$/i.test(title)) return;
      for (const order of ['asc','desc']) {
        select.add(new Option(title + (order==='asc'?' ↑':' ↓'), index+':'+order));
      }
    });
    select.onchange = () => {
      if (!select.value) return;
      const [index,order] = select.value.split(':');
      api.order([Number(index),order]).draw();
    };
    select.options[0].disabled = true;
    api.table().container().prepend(select);
  });
})();
