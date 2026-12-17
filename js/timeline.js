/**
 * Time axis. Switched off in this version: every record is treated as current.
 *
 * It is kept so a later version can show how things changed over time. Records may carry a
 * `since` year (the year a product was recognised, a technique was listed, and so on), and a
 * product an `earlier` one, the earliest its sources give (a notice its own replaces, or an
 * Agri-GI it was before). An international list may have designated a record before any of them
 * (the app says which, through `designated`). When the axis is on, a record is shown once the
 * chosen year reaches the first of them; records without one are always shown.
 *
 * To turn it on: set CONFIG.features.timeline = true in js/app.js, or add ?timeline=1 to the
 * address while developing, or press T on the page (T again turns it off). The address then also
 * carries the chosen year (&year=2010), except when it is the latest year the records give, which
 * is where the axis starts.
 */
(function () {
  'use strict';

  class Timeline {
    /**
     * @param {{enabled: boolean, element: HTMLElement, label: string, year: (number|undefined), designated: (function(Object): ?number|undefined), onChange: function(number): void}} options
     */
    constructor(options) {
      this.enabled = Boolean(options.enabled);
      this.element = options.element;
      this.label = options.label || ''; // the words beside the slider, in the page's language
      this.onChange = options.onChange || function () {};
      // The year an international list designated a record in, if any, which can come before its own.
      this.designated = options.designated || function () {
        return null;
      };
      // The year to start at, from the address; the latest year when none, and held within the
      // records' span once that is known.
      this.wanted = Number.isFinite(options.year) ? options.year : null;
      this.min = null;
      this.max = null;
      this.year = null;
    }

    /** Work out the span of years from the records' first years. */
    setRecords(records) {
      const years = [];
      for (const r of records) {
        if (Number.isFinite(this.firstYear(r))) years.push(this.firstYear(r));
      }
      if (!years.length) return;
      this.min = Math.min.apply(null, years);
      this.max = Math.max.apply(null, years);
      if (this.year === null) this.year = this.wanted === null ? this.max : this.clamp(this.wanted);
      this.render();
    }

    /** A record's own first year: its `earlier` year where it has one, or its `since`. */
    ownYear(record) {
      return Number.isFinite(record.earlier) ? record.earlier : record.since;
    }

    /** The first year a record is shown in: its own, or the year a list designated it in, if earlier. */
    firstYear(record) {
      const own = this.ownYear(record);
      const designated = this.designated(record);
      return Number.isFinite(designated) && !(own <= designated) ? designated : own;
    }

    /** Should this record be shown at the chosen year? Always true while the axis is off. */
    accepts(record) {
      return this.reaches(this.firstYear(record));
    }

    /** Has the chosen year reached `year`? Always true while the axis is off, or with no year. */
    reaches(year) {
      if (!this.enabled || this.year === null) return true;
      return !(Number.isFinite(year) && year > this.year);
    }

    /** A year held within the records' span. */
    clamp(year) {
      return Math.max(this.min, Math.min(this.max, Math.round(year)));
    }

    /** The chosen year for the address: null while it is the latest, or before the span is known. */
    addressYear() {
      return this.enabled && this.year !== null && this.year < this.max ? this.year : null;
    }

    setYear(year) {
      if (this.min === null) return;
      const next = this.clamp(year);
      if (next === this.year) return;
      this.year = next;
      this.render();
      this.onChange(next);
    }

    render() {
      if (!this.element) return;
      this.element.hidden = !this.enabled || this.min === null;
      if (this.element.hidden) return;
      if (!this.slider) {
        const label = document.createElement('label');
        label.className = 'timeline-label';
        label.htmlFor = 'timeline-slider';
        label.textContent = this.label;
        this.slider = document.createElement('input');
        this.slider.type = 'range';
        this.slider.id = 'timeline-slider';
        this.slider.step = '1';
        this.slider.addEventListener('input', () => this.setYear(Number(this.slider.value)));
        this.readout = document.createElement('output');
        this.readout.className = 'timeline-year';
        this.readout.htmlFor = 'timeline-slider';
        this.element.append(label, this.slider, this.readout);
      }
      this.slider.min = String(this.min);
      this.slider.max = String(this.max);
      this.slider.value = String(this.year);
      this.readout.textContent = String(this.year);
    }
  }

  window.FoodMapTimeline = Timeline;
})();
