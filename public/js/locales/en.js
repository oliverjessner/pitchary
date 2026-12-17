import common from "./common.js";
import views from "./views.js";
import outreach from "./outreach.js";
import dialogs from "./dialogs.js";
import finance from "./finance.js";
import widgets from "./widgets.js";
import errors from "./errors.js";
import invoices from "./invoices.js";
import mcpActivities from "./mcp-activities.js";

export const catalogs = {
  common,
  views,
  outreach,
  dialogs,
  finance,
  widgets,
  errors,
  invoices,
  mcpActivities,
};
export default Object.assign({}, ...Object.values(catalogs));
