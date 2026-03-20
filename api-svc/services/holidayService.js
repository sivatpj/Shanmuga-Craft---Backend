// api-svc/services/holidayService.js

const { executeWithLogging, getConnectionPool } = require('../utils/serviceHelper');

exports.InsertHoliday = async (reqJson) => {
    return await executeWithLogging('InsertHoliday', reqJson, async () => {
        const pool = await getConnectionPool();
        const [results] = await pool.query(
            `CALL S_INSERT_HOLIDAY(?, ?, ?)`,
            [reqJson.Date, reqJson.Year, reqJson.Reason]
        );
        return results[0][0];
    });
};

exports.UpdateHoliday = async (reqJson) => {
    return await executeWithLogging('UpdateHoliday', reqJson, async () => {
        const pool = await getConnectionPool();
        const [results] = await pool.query(
            `CALL S_UPDATE_HOLIDAY(?, ?, ?, ?)`,
            [reqJson.HolidayID, reqJson.Date, reqJson.Year, reqJson.Reason]
        );
        return results[0][0];
    });
};

exports.DeleteHoliday = async (reqJson) => {
    return await executeWithLogging('DeleteHoliday', reqJson, async () => {
        const pool = await getConnectionPool();
        const [results] = await pool.query(
            `CALL S_DELETE_HOLIDAY(?)`,
            [reqJson.HolidayID]
        );
        return results[0][0];
    });
};

exports.GetHolidayList = async (reqJson) => {
    return await executeWithLogging('GetHolidayList', reqJson, async () => {
        const pool = await getConnectionPool();
        const [results] = await pool.query(
            `CALL S_GET_HOLIDAY_LIST(?)`,
            [reqJson.Year || 0]
        );
        return results[0];
    });
};